import { Injectable, Inject, NgZone, OnDestroy } from '@angular/core';
import { BehaviorSubject, Observable, Subscription, interval } from 'rxjs';
import { SupabaseService } from './supabase.service';
import { Router } from '@angular/router';
import { MenuService } from '../pages/service/menu.service';
import { SaasMasterService } from './saas-master.service';
import { environment } from '../../environments/environment';

export interface User {
    idusuario: number | string;
    username: string;
    nombre: string;
    email?: string;
    rol?: string;
    idperfil?: number;
    tenantId?: string;
    subdominio?: string;
    verticalId?: string;
    planId?: string;
    rolCodigo?: string;
    rolNombre?: string;
    token?: string;
    pinSeguridad?: string;
    esSuperadmin?: boolean;
    esPropietario?: boolean;
}

@Injectable({
    providedIn: 'root'
})
export class AuthService implements OnDestroy {
    private currentUserSubject = new BehaviorSubject<User | null>(null);
    public currentUser$ = this.currentUserSubject.asObservable();
    private isAuthenticatedSubject = new BehaviorSubject<boolean>(false);
    public isAuthenticated$ = this.isAuthenticatedSubject.asObservable();

    private readonly SESSION_DURATION_MS = 24 * 60 * 60 * 1000; // 24 horas
    private readonly MASTER_SESSION_TABLE = 'sesion_usuario_master';

    /** Razón del cierre de sesión forzado (para mostrar mensaje en login) */
    public sessionClosedReason: string | null = null;

    /** Canal Realtime activo */
    private realtimeChannel: any = null;
    private realtimeRetryTimer: any = null;
    private sessionPollingSub: Subscription | null = null;
    private activeSessionToken: string | null = null;
    private activeSessionKey: string | null = null;
    private masterSessionTableUnavailable = false;
    private sessionCheckInFlight = false;
    private lastMasterValidateAt = 0;
    private readonly onWindowFocusOrVisible = () => {
        if (typeof document === 'undefined' || document.visibilityState === 'visible') {
            this.verificarSesionUnicaAhora();
        }
    };
    private readonly onStorageSync = (ev: StorageEvent) => {
        if (ev.key !== 'currentUser' || !this.activeSessionToken) return;
        if (!ev.newValue) {
            this.expulsarSesionActual('Tu sesión fue cerrada.', false);
            return;
        }
        try {
            const next = JSON.parse(ev.newValue);
            if (next?.sessionToken && next.sessionToken !== this.activeSessionToken) {
                this.expulsarSesionActual('Tu sesión fue cerrada porque se inició sesión desde otra pestaña o dispositivo.', true);
            }
        } catch {
            // ignore malformed storage
        }
    };

    constructor(
        private supabaseService: SupabaseService,
        private saasMasterService: SaasMasterService,
        @Inject(MenuService) private menuService: MenuService,
        private router: Router,
        private ngZone: NgZone
    ) {
        this.checkStoredSession();
    }

    ngOnDestroy(): void {
        this.detenerVigilanciaSesion();
    }

    // ─────────────────────────────────────────────────────────────
    // Helpers
    // ─────────────────────────────────────────────────────────────

    /** Genera un UUID v4 simple */
    private generateSessionToken(): string {
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
            const r = (Math.random() * 16) | 0;
            return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
        });
    }

    // ─────────────────────────────────────────────────────────────
    // Sesión almacenada
    // ─────────────────────────────────────────────────────────────

    private checkStoredSession() {
        const storedUser = localStorage.getItem('currentUser');
        if (!storedUser) return;

        try {
            const parsed = JSON.parse(storedUser);

            // Verificar expiración (24 horas)
            const elapsed = Date.now() - (parsed.loginAt ?? 0);
            if (elapsed > this.SESSION_DURATION_MS) {
                console.warn('Sesión expirada. Se requiere nuevo inicio de sesión.');
                this.clearLocalSession();
                return;
            }

            const { loginAt: _, menuData: __, ...user } = parsed;
            this.currentUserSubject.next(user);
            this.isAuthenticatedSubject.next(true);

            // Reanudar vigilancia Realtime de sesión y estado (soporta UUID de SaaS Master y ID numérico)
            if (parsed.sessionToken && (parsed.idusuario || parsed.email || parsed.username)) {
                this.watchSessionToken(user, parsed.sessionToken, false);
            }

            // Verificar inmediatamente en segundo plano si el usuario o negocio siguen activos
            if (parsed.idusuario) {
                this.verifyUserAndTenantActive(parsed.idusuario);
            }
        } catch (err) {
            console.error('Error parsing stored user:', err);
            this.clearLocalSession();
        }
    }

    /**
     * Kill-Switch: Verifica si el usuario o la membresía del restaurante han sido suspendidos
     */
    private async verifyUserAndTenantActive(idusuario: number | string) {
        try {
            // 1. Verificar estado del usuario en la BD de Supabase
            // Si idusuario es numérico, consultar por idusuario; si es UUID de SaaS Master, consultar por username
            const isNumeric = typeof idusuario === 'number' || (!isNaN(Number(idusuario)) && !String(idusuario).includes('-'));
            if (isNumeric) {
                const numericId = Number(idusuario);
                const { data: dbUser, error } = await this.supabaseService.client
                    .from('usuario')
                    .select('estado')
                    .eq('idusuario', numericId)
                    .maybeSingle();

                if (!error && dbUser && (dbUser.estado === '0' || dbUser.estado === 0)) {
                    console.warn('[Auth] Kill-Switch: Usuario detectado como inactivo/suspendido.');
                    this.sessionClosedReason = 'Tu cuenta o membresía ha sido suspendida por administración.';
                    this.logout(true);
                    return;
                }
            } else {
                const currentU = this.getCurrentUser();
                if (currentU?.username) {
                    // Para usuarios autenticados vía SaaS Master con UUID
                    const { data: dbUser, error } = await this.supabaseService.client
                        .from('usuario')
                        .select('estado')
                        .eq('username', currentU.username)
                        .maybeSingle();

                    if (!error && dbUser && (dbUser.estado === '0' || dbUser.estado === 0)) {
                        console.warn('[Auth] Kill-Switch: Usuario detectado como inactivo/suspendido.');
                        this.sessionClosedReason = 'Tu cuenta o membresía ha sido suspendida por administración.';
                        this.logout(true);
                        return;
                    }
                }
            }

            // 2. Verificar estado del Negocio (Tenant) en SaaS Master
            const subdominio = localStorage.getItem('subdominio') || environment.defaultSubdomain;
            if (subdominio) {
                const tenant = await this.saasMasterService.getTenantBySubdomain(subdominio);
                if (tenant && tenant.estado && tenant.estado !== 'ACTIVO') {
                    console.warn(`[Auth] Kill-Switch: Negocio ${subdominio} en estado ${tenant.estado}`);
                    this.sessionClosedReason = `La membresía del restaurante se encuentra ${tenant.estado.toLowerCase()}. Comunícate con soporte para reactivar el servicio.`;
                    this.logout(true);
                    return;
                }
            }
        } catch (err) {
            console.warn('[Auth] Verificación periódica de estado en background completada:', err);
        }
    }

    private clearLocalSession() {
        localStorage.removeItem('currentUser');
        localStorage.removeItem('userMenuData');
        localStorage.removeItem('auth_token');
        localStorage.removeItem('saas_master_token');
        localStorage.removeItem('tenant_id');
        localStorage.removeItem('subdominio');
        this.detenerVigilanciaSesion();
    }

    private getSessionKey(user: Partial<User> | number | string): string {
        if (typeof user === 'number' || typeof user === 'string') {
            return String(user).trim().toLowerCase();
        }
        return String(user.idusuario || user.email || user.username || '').trim().toLowerCase();
    }

    private isTableMissingError(error: any): boolean {
        const msg = String(error?.message || '').toLowerCase();
        const code = String(error?.code || '');
        return error?.status === 404 || code === 'PGRST205' || code === '42P01' || msg.includes('could not find the table') || msg.includes('does not exist');
    }

    private expulsarSesionActual(motivo: string, preserveNewerLocalStorage: boolean = false): void {
        if (!this.activeSessionToken && !this.isAuthenticatedSubject.value) return;

        let localTieneOtraSesion = false;
        try {
            const raw = localStorage.getItem('currentUser');
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed?.sessionToken && parsed.sessionToken !== this.activeSessionToken) {
                    localTieneOtraSesion = true;
                }
            }
        } catch {}

        this.ngZone.run(() => {
            this.sessionClosedReason = motivo;
            if (preserveNewerLocalStorage || localTieneOtraSesion) {
                // Otro tab del mismo navegador escribió una sesión más reciente; no borrar su localStorage
                this.detenerVigilanciaSesion();
                this.currentUserSubject.next(null);
                this.isAuthenticatedSubject.next(false);
                this.router.navigate(['/auth/login']);
            } else {
                this.logout(true);
            }
        });
    }

    /**
     * Registra en Supabase el token único de la sesión recién iniciada desde SaaS Master
     * para que cualquier otro dispositivo con el mismo usuario sea expulsado al instante.
     */
    private async registrarSesionActivaEnServidor(user: User, sessionToken: string): Promise<void> {
        const sessionKey = this.getSessionKey(user);
        if (!sessionKey) return;

        // 1. Guardar en tabla dedicada para usuarios SaaS Master (UUID / email)
        if (!this.masterSessionTableUnavailable) {
            try {
                const { error } = await this.supabaseService.client.from(this.MASTER_SESSION_TABLE).upsert(
                    {
                        usuario_id: sessionKey,
                        email: user.email || null,
                        username: user.username || null,
                        tenant_id: user.tenantId || null,
                        session_token: sessionToken,
                        updated_at: new Date().toISOString()
                    },
                    { onConflict: 'usuario_id' }
                );
                if (error) {
                    if (this.isTableMissingError(error)) {
                        this.masterSessionTableUnavailable = true;
                    } else {
                        console.warn('[Auth] No se pudo registrar sesion_usuario_master:', error.message);
                    }
                }
            } catch (err) {
                console.warn('[Auth] Error registrando sesion_usuario_master:', err);
            }
        }

        // 2. Sincronizar también en tabla local usuario (por idusuario numérico o username coincidente)
        try {
            const isNumeric = typeof user.idusuario === 'number' || (!isNaN(Number(user.idusuario)) && !String(user.idusuario).includes('-'));
            if (isNumeric) {
                await this.supabaseService.client.from('usuario').update({ session_token: sessionToken }).eq('idusuario', Number(user.idusuario));
            } else if (user.username) {
                await this.supabaseService.client.from('usuario').update({ session_token: sessionToken }).ilike('username', user.username);
            }
        } catch (err) {
            console.warn('[Auth] Error sincronizando session_token en usuario:', err);
        }
    }

    private async verificarSesionUnicaAhora(): Promise<void> {
        const user = this.getCurrentUser();
        const myToken = this.activeSessionToken;
        const sessionKey = this.activeSessionKey;
        if (!user || !myToken || !sessionKey || this.sessionCheckInFlight) return;

        this.sessionCheckInFlight = true;
        try {
            // 1. Verificar en tabla de sesiones SaaS Master
            if (!this.masterSessionTableUnavailable) {
                const { data, error } = await this.supabaseService.client
                    .from(this.MASTER_SESSION_TABLE)
                    .select('session_token')
                    .eq('usuario_id', sessionKey)
                    .maybeSingle();

                if (error && this.isTableMissingError(error)) {
                    this.masterSessionTableUnavailable = true;
                } else if (!error && data?.session_token && data.session_token !== myToken) {
                    console.warn('[Auth] Sesión desplazada detectada en sesion_usuario_master.');
                    this.expulsarSesionActual('Tu sesión fue cerrada porque se inició sesión con este usuario en otro dispositivo.');
                    return;
                }
            }

            // 2. Verificar también en tabla usuario si existe coincidencia (por idusuario o username)
            const isNumeric = typeof user.idusuario === 'number' || (!isNaN(Number(user.idusuario)) && !String(user.idusuario).includes('-'));
            const query = this.supabaseService.client.from('usuario').select('session_token, estado');
            const { data: dbUser, error: userErr } = isNumeric
                ? await query.eq('idusuario', Number(user.idusuario)).maybeSingle()
                : user.username
                    ? await query.ilike('username', user.username).maybeSingle()
                    : { data: null, error: null };

            if (!userErr && dbUser) {
                if (dbUser.estado === '0' || dbUser.estado === 0) {
                    this.expulsarSesionActual('Tu cuenta o el acceso al sistema ha sido suspendido por administración.');
                    return;
                }
                if (dbUser.session_token && dbUser.session_token !== myToken) {
                    console.warn('[Auth] Sesión desplazada detectada en usuario.');
                    this.expulsarSesionActual('Tu sesión fue cerrada porque se inició sesión con este usuario en otro dispositivo.');
                    return;
                }
            }

            // 3. Validar sesión única autoritativa en SaaS Master API (/api/v1/auth/validate)
            const saasToken = localStorage.getItem('saas_master_token') || user.token;
            const ahora = Date.now();
            if (saasToken && ahora - this.lastMasterValidateAt >= 15000) {
                this.lastMasterValidateAt = ahora;
                const masterCheck = await this.saasMasterService.validateSession(saasToken);
                if (masterCheck && masterCheck.valid === false) {
                    const reason = masterCheck.reason || '';
                    if (reason === 'USER_INACTIVE') {
                        this.expulsarSesionActual('Tu cuenta o el acceso al sistema ha sido suspendido por administración.');
                    } else if (reason === 'TENANT_INACTIVE') {
                        this.expulsarSesionActual('La membresía del restaurante se encuentra inactiva. Comunícate con soporte.');
                    } else if (reason === 'SESSION_REPLACED') {
                        this.expulsarSesionActual('Tu sesión fue cerrada porque se inició sesión con este usuario en otro dispositivo.');
                    } else if (reason === 'TOKEN_INVALID') {
                        this.expulsarSesionActual('Tu sesión expiró o dejó de ser válida. Vuelve a iniciar sesión.');
                    }
                    return;
                }
            }
        } catch (err) {
            console.warn('[Auth] Error verificando sesión única:', err);
        } finally {
            this.sessionCheckInFlight = false;
        }
    }

    // ─────────────────────────────────────────────────────────────
    // Realtime + Broadcast + Polling: vigilar session_token único
    // ─────────────────────────────────────────────────────────────

    private watchSessionToken(userOrId: User | number | string, myToken: string, notificarOtrosDispositivos: boolean = false) {
        this.detenerVigilanciaSesion();

        const userObj: User =
            typeof userOrId === 'object'
                ? userOrId
                : ({ idusuario: userOrId, username: String(userOrId), nombre: String(userOrId) } as User);

        const sessionKey = this.getSessionKey(userObj);
        if (!sessionKey || !myToken) return;

        this.activeSessionToken = myToken;
        this.activeSessionKey = sessionKey;

        console.log(`[Auth] Iniciando vigilancia de sesión única para ${sessionKey}. Token: ${myToken.substring(0, 8)}...`);

        // Verificación inmediata al restaurar sesión (por si otro dispositivo entró mientras este estaba apagado)
        if (!notificarOtrosDispositivos) {
            this.verificarSesionUnicaAhora();
        }

        let pendingBroadcast = notificarOtrosDispositivos;
        const channelName = `session_master_${sessionKey.replace(/[^a-z0-9_-]/gi, '_')}`;

        const canal = this.supabaseService.client
            .channel(channelName, { config: { broadcast: { self: false } } })
            .on('broadcast', { event: 'session-replaced' }, (msg: any) => {
                const newToken = msg?.payload?.sessionToken;
                if (newToken && newToken !== myToken) {
                    console.warn('[Auth] ⚠️ Nueva sesión detectada vía Broadcast. Expulsando sesión actual...');
                    this.expulsarSesionActual('Tu sesión fue cerrada porque se inició sesión con este usuario en otro dispositivo.');
                }
            });

        // Escuchar postgres_changes en sesion_usuario_master (UUID / SaaS Master)
        if (!this.masterSessionTableUnavailable) {
            canal.on(
                'postgres_changes',
                {
                    event: '*',
                    schema: 'public',
                    table: this.MASTER_SESSION_TABLE,
                    filter: `usuario_id=eq.${sessionKey}`
                },
                (payload: any) => {
                    const newToken = payload.new?.session_token;
                    if (newToken && newToken !== myToken) {
                        console.warn('[Auth] ⚠️ Sesión desplazada detectada en BD (sesion_usuario_master).');
                        this.expulsarSesionActual('Tu sesión fue cerrada porque se inició sesión con este usuario en otro dispositivo.');
                    }
                }
            );
        }

        // Escuchar postgres_changes también en tabla usuario si aplica
        const isNumeric = typeof userObj.idusuario === 'number' || (!isNaN(Number(userObj.idusuario)) && !String(userObj.idusuario).includes('-'));
        if (isNumeric) {
            canal.on(
                'postgres_changes',
                {
                    event: 'UPDATE',
                    schema: 'public',
                    table: 'usuario',
                    filter: `idusuario=eq.${Number(userObj.idusuario)}`
                },
                (payload: any) => {
                    const newToken = payload.new?.session_token;
                    const nuevoEstado = payload.new?.estado;
                    if (nuevoEstado === '0' || nuevoEstado === 0) {
                        this.expulsarSesionActual('Tu cuenta o el acceso al sistema ha sido suspendido por administración.');
                        return;
                    }
                    if (newToken && newToken !== myToken) {
                        this.expulsarSesionActual('Tu sesión fue cerrada porque se inició sesión con este usuario en otro dispositivo.');
                    }
                }
            );
        }

        this.realtimeChannel = canal.subscribe((status: string) => {
            console.log(`[Auth] Estado Realtime sesión única: ${status}`);
            if (status === 'SUBSCRIBED' && pendingBroadcast) {
                pendingBroadcast = false;
                try {
                    canal.send({
                        type: 'broadcast',
                        event: 'session-replaced',
                        payload: { usuarioId: sessionKey, sessionToken: myToken, ts: Date.now() }
                    });
                } catch {}
            } else if ((status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') && this.activeSessionToken === myToken && !this.realtimeRetryTimer) {
                this.realtimeRetryTimer = setTimeout(() => {
                    this.realtimeRetryTimer = null;
                    if (this.activeSessionToken === myToken && this.getCurrentUser()) {
                        this.watchSessionToken(this.getCurrentUser()!, myToken, false);
                    }
                }, 5000);
            }
        });

        // Respaldo cada 10 s + al volver a enfocar pestaña / celular
        this.sessionPollingSub = interval(10000).subscribe(() => {
            if (typeof document === 'undefined' || document.visibilityState === 'visible') {
                this.verificarSesionUnicaAhora();
            }
        });

        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', this.onWindowFocusOrVisible);
        }
        if (typeof window !== 'undefined') {
            window.addEventListener('focus', this.onWindowFocusOrVisible);
            window.addEventListener('online', this.onWindowFocusOrVisible);
            window.addEventListener('storage', this.onStorageSync);
        }
    }

    private detenerVigilanciaSesion() {
        this.activeSessionToken = null;
        this.activeSessionKey = null;
        if (this.realtimeRetryTimer) {
            clearTimeout(this.realtimeRetryTimer);
            this.realtimeRetryTimer = null;
        }
        if (this.sessionPollingSub) {
            this.sessionPollingSub.unsubscribe();
            this.sessionPollingSub = null;
        }
        if (typeof document !== 'undefined') {
            document.removeEventListener('visibilitychange', this.onWindowFocusOrVisible);
        }
        if (typeof window !== 'undefined') {
            window.removeEventListener('focus', this.onWindowFocusOrVisible);
            window.removeEventListener('online', this.onWindowFocusOrVisible);
            window.removeEventListener('storage', this.onStorageSync);
        }
        this.unsubscribeRealtime();
    }

    private unsubscribeRealtime() {
        if (this.realtimeChannel) {
            try {
                this.supabaseService.client.removeChannel(this.realtimeChannel);
            } catch {}
            this.realtimeChannel = null;
        }
    }

    // ─────────────────────────────────────────────────────────────
    // Login con SaaS Master
    // ─────────────────────────────────────────────────────────────

    async login(usernameOrEmail: string, password: string): Promise<{ success: boolean; message?: string; user?: User }> {
        try {
            const res = await this.saasMasterService.login(usernameOrEmail, password);

            if (!res.success || !res.data) {
                return { success: false, message: res.message || 'Usuario o contraseña incorrectos en SaaS Master' };
            }

            const authData = res.data;

            // Validar que pertenezca a la vertical gastronómica
            if (authData.verticalId && authData.verticalId !== 'RESTAURANTE') {
                return { 
                    success: false, 
                    message: `Este usuario pertenece a la vertical ${authData.verticalId}, no a RESTAURANTE.` 
                };
            }

            // Mapeo inteligente de roles a idperfil para compatibilidad con la app existente
            let idperfil = 1;
            const rolCode = (authData.rolCodigo || '').toUpperCase();
            if (rolCode.includes('ADMIN') || authData.esSuperadmin || authData.esPropietario) {
                idperfil = 1;
            } else if (rolCode.includes('MOZO') || rolCode.includes('MESERO')) {
                idperfil = 2;
            } else if (rolCode.includes('COCIN') || rolCode.includes('CHEF')) {
                idperfil = 3;
            } else if (rolCode.includes('CAJER')) {
                idperfil = 4;
            }

            const cleanUsername = usernameOrEmail.includes('@') ? usernameOrEmail.split('@')[0] : usernameOrEmail;

            const user: User = {
                idusuario: authData.usuarioId,
                username: cleanUsername,
                nombre: authData.nombreCompleto || cleanUsername,
                email: authData.email,
                rol: authData.rolNombre || 'Colaborador',
                idperfil: idperfil,
                tenantId: authData.tenantId,
                subdominio: authData.subdominio,
                verticalId: authData.verticalId,
                planId: authData.planId,
                rolCodigo: authData.rolCodigo,
                rolNombre: authData.rolNombre,
                token: authData.token,
                pinSeguridad: authData.pinSeguridad,
                esSuperadmin: authData.esSuperadmin,
                esPropietario: authData.esPropietario
            };

            // Fetch menu data correspondiente al perfil
            const menuData = await this.fetchAndStoreMenuData(idperfil);

            // Usar sessionToken emitido por SaaS Master (o generar uno local si aún no viene)
            const sessionToken = authData.sessionToken || this.generateSessionToken();

            // Guardar sesión en localStorage
            const userData = {
                ...user,
                menuData,
                loginAt: Date.now(),
                sessionToken
            };

            localStorage.setItem('currentUser', JSON.stringify(userData));
            localStorage.setItem('auth_token', authData.token);
            localStorage.setItem('saas_master_token', authData.token);
            localStorage.setItem('tenant_id', authData.tenantId);
            localStorage.setItem('subdominio', authData.subdominio);

            // Actualizar observables
            this.currentUserSubject.next(user);
            this.isAuthenticatedSubject.next(true);

            // Persistir token único en BD e iniciar vigilancia + notificar expulsión a otras sesiones
            await this.registrarSesionActivaEnServidor(user, sessionToken);
            this.watchSessionToken(user, sessionToken, true);

            return { success: true, user };
        } catch (error: any) {
            console.error('[AuthService] Error en autenticación SaaS Master:', error);
            const msg = error?.message || 'Error de conexión con SaaS Master. Intente nuevamente.';
            return { success: false, message: msg };
        }
    }

    // ─────────────────────────────────────────────────────────────
    // Menu data
    // ─────────────────────────────────────────────────────────────

    private async fetchAndStoreMenuData(idperfil: number) {
        try {
            const { data, error } = await this.menuService.getMenuByPerfil(idperfil);
            if (error) {
                console.error('Error fetching menu data:', error);
                return [];
            }
            const menuData = data || [];
            localStorage.setItem('userMenuData', JSON.stringify(menuData));
            localStorage.setItem('userMenuDataVersion', '3');
            return menuData;
        } catch (error) {
            console.error('Error fetching menu data:', error);
            return [];
        }
    }

    // ─────────────────────────────────────────────────────────────
    // Logout
    // ─────────────────────────────────────────────────────────────

    logout(redirectToLogin: boolean = true) {
        this.clearLocalSession();
        this.currentUserSubject.next(null);
        this.isAuthenticatedSubject.next(false);

        if (redirectToLogin) {
            this.router.navigate(['/auth/login']);
        }
    }

    // ─────────────────────────────────────────────────────────────
    // Helpers públicos
    // ─────────────────────────────────────────────────────────────

    getCurrentUser(): User | null {
        return this.currentUserSubject.value;
    }

    isAuthenticated(): boolean {
        const storedUser = localStorage.getItem('currentUser');
        if (storedUser) {
            try {
                const parsed = JSON.parse(storedUser);
                const elapsed = Date.now() - (parsed.loginAt ?? 0);
                if (elapsed > this.SESSION_DURATION_MS) {
                    this.logout(false);
                    return false;
                }
            } catch {
                this.logout(false);
                return false;
            }
        }
        return this.isAuthenticatedSubject.value;
    }

    hasRole(role: string): boolean {
        return this.getCurrentUser()?.rol === role;
    }

    redirectAfterLogin(returnUrl?: string, idperfil?: number) {
        let hasMesas = false;
        try {
            const storedMenuData = localStorage.getItem('userMenuData');
            if (storedMenuData) {
                const menuData = JSON.parse(storedMenuData);
                hasMesas = menuData.some((m: any) => m.menu && (m.menu.ruta === '/mesas' || m.menu.ruta === 'mesas' || (m.menu.nombre && m.menu.nombre.toLowerCase().includes('mesa'))));
            }
        } catch (e) {
            console.error('Error al verificar menu de mesas:', e);
        }

        if (hasMesas) {
            this.router.navigate(['/mesas']);
        } else if (returnUrl && returnUrl !== '/auth/login') {
            this.router.navigate([returnUrl]);
        } else {
            this.router.navigate(['/']);
        }
    }
}
