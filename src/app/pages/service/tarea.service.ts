import { Injectable } from '@angular/core';
import { BehaviorSubject, Observable, Subject, Subscription, interval } from 'rxjs';
import { map } from 'rxjs/operators';
import { SupabaseService } from '../../services/supabase.service';

export type CategoriaTarea = 'compras' | 'mantenimiento' | 'limpieza' | 'administrativo' | 'otro';
export type PrioridadTarea = 'baja' | 'media' | 'alta';
export type RepeticionTarea = 'ninguna' | 'diaria' | 'semanal' | 'mensual';
export type EstadoTarea = 'pendiente' | 'hecha';
export type SituacionTarea = 'vencida' | 'hoy' | 'proxima' | 'sin_fecha' | 'hecha';

export interface ChecklistItem {
    texto: string;
    hecho: boolean;
}

export interface Tarea {
    idtarea: number;
    titulo: string;
    descripcion?: string | null;
    categoria: CategoriaTarea;
    prioridad: PrioridadTarea;
    /** YYYY-MM-DD (fecha de Lima) */
    fecha_limite?: string | null;
    /** HH:mm (hora de Lima) */
    hora_limite?: string | null;
    repeticion: RepeticionTarea;
    /** Días ISO de la semana (1=Lun .. 7=Dom) para repetición semanal */
    repeticion_dias?: number[];
    /** Día del mes (1..31) para repetición mensual */
    repeticion_dia_mes?: number | null;
    checklist: ChecklistItem[];
    estado: EstadoTarea;
    responsable?: string | null;
    creado_por?: string | null;
    completada_at?: string | null;
    completada_por?: string | null;
    /** Mientras esté en el futuro, no se vuelve a avisar de esta tarea */
    pospuesta_hasta?: string | null;
    notificar_whatsapp?: boolean;
    notificar_email?: boolean;
    ultimo_envio_whatsapp?: string | null;
    ultimo_envio_email?: string | null;
    created_at?: string;
    updated_at?: string;
}

export interface TareaNotificacionConfig {
    id: number;
    whatsapp_activo: boolean;
    whatsapp_telefono: string;
    email_activo: boolean;
    email_destino: string;
    hora_resumen: string;
    ultimo_resumen_fecha?: string | null;
}

export interface RespuestaEnvioCelular {
    ok: boolean;
    error?: string;
    funcionNoDesplegada?: boolean;
    whatsapp?: { ok: boolean; error?: string; requiereVentana24h?: boolean };
    email?: { ok: boolean; error?: string };
}

export type NuevaTarea = Partial<Omit<Tarea, 'idtarea'>> & { titulo: string };

export interface ResumenTareas {
    vencidas: number;
    hoy: number;
    pendientes: number;
}

export interface ResultadoTarea {
    success: boolean;
    data?: Tarea;
    /** Tarea repetitiva generada al completar la actual */
    siguiente?: Tarea;
    error?: string;
}

export const CATEGORIAS_TAREA: Array<{ value: CategoriaTarea; label: string; icon: string }> = [
    { value: 'compras', label: 'Compras', icon: 'pi-shopping-cart' },
    { value: 'mantenimiento', label: 'Mantenimiento', icon: 'pi-wrench' },
    { value: 'limpieza', label: 'Limpieza', icon: 'pi-sparkles' },
    { value: 'administrativo', label: 'Administrativo', icon: 'pi-briefcase' },
    { value: 'otro', label: 'Otro', icon: 'pi-bookmark' }
];

export const PRIORIDADES_TAREA: Array<{ value: PrioridadTarea; label: string }> = [
    { value: 'alta', label: 'Alta' },
    { value: 'media', label: 'Media' },
    { value: 'baja', label: 'Baja' }
];

export const REPETICIONES_TAREA: Array<{ value: RepeticionTarea; label: string }> = [
    { value: 'ninguna', label: 'No se repite' },
    { value: 'diaria', label: 'Todos los días' },
    { value: 'semanal', label: 'Cada semana' },
    { value: 'mensual', label: 'Cada mes' }
];

export const DIAS_SEMANA_TAREA: Array<{ value: number; corto: string; nombre: string }> = [
    { value: 1, corto: 'Lun', nombre: 'Lunes' },
    { value: 2, corto: 'Mar', nombre: 'Martes' },
    { value: 3, corto: 'Mié', nombre: 'Miércoles' },
    { value: 4, corto: 'Jue', nombre: 'Jueves' },
    { value: 5, corto: 'Vie', nombre: 'Viernes' },
    { value: 6, corto: 'Sáb', nombre: 'Sábado' },
    { value: 7, corto: 'Dom', nombre: 'Domingo' }
];

const ZONA = 'America/Lima';

// ─────────────────────────────────────────────────────────────
// Helpers de fecha/hora (siempre en hora de Lima, sin depender del reloj del equipo)
// ─────────────────────────────────────────────────────────────

export function fechaHoyLima(): string {
    return new Date().toLocaleDateString('en-CA', { timeZone: ZONA });
}

export function horaAhoraLima(): string {
    return new Date().toLocaleTimeString('en-GB', { timeZone: ZONA, hour: '2-digit', minute: '2-digit', hour12: false });
}

export function sumarDias(fecha: string, dias: number): string {
    const [y, m, d] = fecha.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + dias)).toISOString().slice(0, 10);
}

function sumarMeses(fecha: string, meses: number): string {
    const [y, m, d] = fecha.split('-').map(Number);
    const total = m - 1 + meses;
    const ny = y + Math.floor(total / 12);
    const nm = ((total % 12) + 12) % 12;
    const ultimoDia = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
    return new Date(Date.UTC(ny, nm, Math.min(d, ultimoDia))).toISOString().slice(0, 10);
}

export function diferenciaDias(a: string, b: string): number {
    const [ay, am, ad] = a.split('-').map(Number);
    const [by, bm, bd] = b.split('-').map(Number);
    return Math.round((Date.UTC(ay, am - 1, ad) - Date.UTC(by, bm - 1, bd)) / 86400000);
}

export function fechaEnLimaDesdeIso(iso: string | null | undefined): string {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString('en-CA', { timeZone: ZONA });
}

/** Devuelve el día de la semana ISO (1 = Lunes .. 7 = Domingo) para una fecha YYYY-MM-DD */
export function diaSemanaIso(fecha: string = fechaHoyLima()): number {
    const [y, m, d] = fecha.split('-').map(Number);
    const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Dom..6=Sab
    return day === 0 ? 7 : day;
}

export function proximaFechaDiaria(hora?: string | null, hoy: string = fechaHoyLima(), ahora: string = horaAhoraLima()): string {
    if (hora && hora < ahora) return sumarDias(hoy, 1);
    return hoy;
}

export function proximaFechaSemanal(
    dias: number[],
    hora?: string | null,
    hoy: string = fechaHoyLima(),
    ahora: string = horaAhoraLima()
): string {
    const validos = (dias || []).filter((d) => d >= 1 && d <= 7);
    const listaDias = validos.length > 0 ? validos : [diaSemanaIso(hoy)];
    const startOffset = hora && hora < ahora ? 1 : 0;
    for (let offset = startOffset; offset <= 14; offset++) {
        const cand = sumarDias(hoy, offset);
        if (listaDias.includes(diaSemanaIso(cand))) return cand;
    }
    return hoy;
}

export function proximaFechaMensual(
    diaMes: number,
    hora?: string | null,
    hoy: string = fechaHoyLima(),
    ahora: string = horaAhoraLima()
): string {
    const objetivo = Math.min(31, Math.max(1, Math.round(diaMes || 1)));
    const [y, m] = hoy.split('-').map(Number);
    for (let addMes = 0; addMes <= 2; addMes++) {
        const totalM = m - 1 + addMes;
        const ny = y + Math.floor(totalM / 12);
        const nm = ((totalM % 12) + 12) % 12;
        const ultimoDia = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
        const diaReal = Math.min(objetivo, ultimoDia);
        const cand = new Date(Date.UTC(ny, nm, diaReal)).toISOString().slice(0, 10);
        if (cand > hoy) return cand;
        if (cand === hoy && (!hora || hora >= ahora)) return cand;
    }
    return hoy;
}

export function correspondeRepetirEnFecha(t: Tarea, fecha: string = fechaHoyLima()): boolean {
    if (t.repeticion === 'diaria') return true;
    if (t.repeticion === 'semanal') {
        const dias = t.repeticion_dias && t.repeticion_dias.length > 0
            ? t.repeticion_dias
            : t.fecha_limite
              ? [diaSemanaIso(t.fecha_limite)]
              : [];
        return dias.includes(diaSemanaIso(fecha));
    }
    if (t.repeticion === 'mensual') {
        const diaCfg =
            t.repeticion_dia_mes || (t.fecha_limite ? Number(t.fecha_limite.slice(8, 10)) : 0);
        if (!diaCfg) return false;
        const [y, m, d] = fecha.split('-').map(Number);
        const ultimoDia = new Date(Date.UTC(y, m, 0)).getUTCDate();
        return d === Math.min(diaCfg, ultimoDia);
    }
    return false;
}

export function siguienteFecha(fecha: string, repeticion: RepeticionTarea): string {
    switch (repeticion) {
        case 'diaria':
            return sumarDias(fecha, 1);
        case 'semanal':
            return sumarDias(fecha, 7);
        case 'mensual':
            return sumarMeses(fecha, 1);
        default:
            return fecha;
    }
}

export function situacionTarea(t: Tarea, hoy: string = fechaHoyLima(), ahora: string = horaAhoraLima()): SituacionTarea {
    if (t.estado === 'hecha') return 'hecha';
    if (!t.fecha_limite) return 'sin_fecha';
    if (t.fecha_limite < hoy) return 'vencida';
    if (t.fecha_limite === hoy) {
        return t.hora_limite && t.hora_limite < ahora ? 'vencida' : 'hoy';
    }
    return 'proxima';
}

export function estaPospuesta(t: Tarea, ahoraMs: number = Date.now()): boolean {
    return !!t.pospuesta_hasta && new Date(t.pospuesta_hasta).getTime() > ahoraMs;
}

@Injectable({
    providedIn: 'root'
})
export class TareaService {
    private readonly LOCAL_KEY = 'willy_tareas_v1';
    private readonly LOCAL_CONFIG_KEY = 'willy_tareas_notif_config_v1';

    private tareasSubject = new BehaviorSubject<Tarea[]>([]);
    private cargadoSubject = new BehaviorSubject<boolean>(false);
    private modoLocalSubject = new BehaviorSubject<boolean>(false);
    private alertaManualSubject = new Subject<Tarea>();

    readonly tareas$: Observable<Tarea[]> = this.tareasSubject.asObservable();
    readonly cargado$: Observable<boolean> = this.cargadoSubject.asObservable();
    /** true cuando la tabla `tarea` aún no existe en Supabase y se usa el almacenamiento del navegador */
    readonly modoLocal$: Observable<boolean> = this.modoLocalSubject.asObservable();
    readonly alertaManual$: Observable<Tarea> = this.alertaManualSubject.asObservable();
    readonly resumen$: Observable<ResumenTareas> = this.tareas$.pipe(map((lista) => this.calcularResumen(lista)));

    private monitoreoActivo = false;
    private listeners = 0;
    private pollSub: Subscription | null = null;
    private realtimeChannel: any = null;

    constructor(private supabaseService: SupabaseService) {}

    private get client() {
        return this.supabaseService.client;
    }

    get snapshot(): Tarea[] {
        return this.tareasSubject.value;
    }

    get modoLocal(): boolean {
        return this.modoLocalSubject.value;
    }

    // ─────────────────────────────────────────────────────────────
    // Acceso y usuario
    // ─────────────────────────────────────────────────────────────

    /** Administrador, o cualquier perfil al que se le haya asignado el menú "Tareas". */
    tieneAcceso(): boolean {
        try {
            const user = JSON.parse(localStorage.getItem('currentUser') || 'null');
            if (!user) return false;
            const rol = String(user.rolNombre || user.rol || user.rolCodigo || '').toLowerCase();
            if (Number(user.idperfil) === 1 || user.esSuperadmin || user.esPropietario || rol.includes('admin')) {
                return true;
            }
            const menu = JSON.parse(localStorage.getItem('userMenuData') || '[]');
            return (
                Array.isArray(menu) &&
                menu.some((m: any) => {
                    const ruta = String(m?.menu?.ruta || '')
                        .replace(/^\/+/, '')
                        .toLowerCase();
                    return ruta === 'tareas';
                })
            );
        } catch {
            return false;
        }
    }

    usuarioActual(): string {
        try {
            const user = JSON.parse(localStorage.getItem('currentUser') || 'null');
            return String(user?.nombre || user?.username || 'Usuario');
        } catch {
            return 'Usuario';
        }
    }

    // ─────────────────────────────────────────────────────────────
    // Monitoreo (carga periódica + Realtime)
    // ─────────────────────────────────────────────────────────────

    iniciarMonitoreo(): void {
        this.listeners++;
        if (this.monitoreoActivo) return;
        this.monitoreoActivo = true;
        this.cargar();
        this.pollSub = interval(60000).subscribe(() => {
            if (typeof document === 'undefined' || document.visibilityState === 'visible') {
                this.cargar();
            }
        });
    }

    detenerMonitoreo(): void {
        this.listeners = Math.max(0, this.listeners - 1);
        if (this.listeners > 0) return;
        this.monitoreoActivo = false;
        this.pollSub?.unsubscribe();
        this.pollSub = null;
        this.cerrarRealtime();
    }

    private suscribirRealtime(): void {
        if (this.realtimeChannel) return;
        try {
            this.realtimeChannel = this.client
                .channel('tareas-live')
                .on('postgres_changes', { event: '*', schema: 'public', table: 'tarea' }, () => this.cargar())
                .subscribe();
        } catch (err) {
            console.warn('[TareaService] No se pudo iniciar Realtime:', err);
        }
    }

    private cerrarRealtime(): void {
        if (!this.realtimeChannel) return;
        try {
            this.client.removeChannel(this.realtimeChannel);
        } catch {}
        this.realtimeChannel = null;
    }

    private esErrorTablaNoExiste(error: any): boolean {
        if (!error) return false;
        const msg = String(error.message || error.details || '').toLowerCase();
        const code = String(error.code || '');
        return code === '42P01' || code === 'PGRST205' || msg.includes('does not exist') || msg.includes('schema cache') || msg.includes('could not find the table');
    }

    async cargar(): Promise<Tarea[]> {
        try {
            const { data, error } = await this.client.from('tarea').select('*').is('deleted', null).order('created_at', { ascending: false }).limit(500);

            if (error) {
                if (this.esErrorTablaNoExiste(error)) {
                    this.modoLocalSubject.next(true);
                    this.cerrarRealtime();
                    const local = this.leerLocal();
                    this.tareasSubject.next(local);
                    this.cargadoSubject.next(true);
                    return local;
                }
                console.warn('[TareaService] Error cargando tareas:', error);
                this.cargadoSubject.next(true);
                return this.tareasSubject.value;
            }

            this.modoLocalSubject.next(false);
            const lista = (data || []).map((row: any) => this.normalizar(row));
            await this.reactivarRepetitivasDeDiasAnteriores(lista);
            this.tareasSubject.next(lista);
            this.cargadoSubject.next(true);
            if (this.monitoreoActivo) this.suscribirRealtime();
            return lista;
        } catch (err) {
            console.warn('[TareaService] Excepción cargando tareas:', err);
            this.cargadoSubject.next(true);
            return this.tareasSubject.value;
        }
    }

    // ─────────────────────────────────────────────────────────────
    // Consultas derivadas
    // ─────────────────────────────────────────────────────────────

    calcularResumen(lista: Tarea[]): ResumenTareas {
        const hoy = fechaHoyLima();
        const ahora = horaAhoraLima();
        let vencidas = 0;
        let delDia = 0;
        let pendientes = 0;
        for (const t of lista) {
            if (t.estado !== 'pendiente') continue;
            pendientes++;
            const s = situacionTarea(t, hoy, ahora);
            if (s === 'vencida') vencidas++;
            else if (s === 'hoy') delDia++;
        }
        return { vencidas, hoy: delDia, pendientes };
    }

    /** Tareas cuya hora ya llegó hoy y siguen pendientes (y no están pospuestas). */
    tareasParaAlertar(lista: Tarea[] = this.snapshot): Tarea[] {
        const hoy = fechaHoyLima();
        const ahora = horaAhoraLima();
        const ahoraMs = Date.now();
        return lista.filter(
            (t) => t.estado === 'pendiente' && t.fecha_limite === hoy && !!t.hora_limite && t.hora_limite <= ahora && !estaPospuesta(t, ahoraMs)
        );
    }

    emitirAvisoPrueba(): void {
        this.alertaManualSubject.next({
            idtarea: -1,
            titulo: 'Así se verá tu recordatorio (comprar platos)',
            categoria: 'compras',
            prioridad: 'media',
            repeticion: 'ninguna',
            checklist: [],
            estado: 'pendiente',
            fecha_limite: fechaHoyLima(),
            hora_limite: horaAhoraLima()
        });
    }

    // ─────────────────────────────────────────────────────────────
    // Operaciones
    // ─────────────────────────────────────────────────────────────

    async crear(input: NuevaTarea): Promise<ResultadoTarea> {
        const payload = this.construirPayload(input);
        if (!payload.titulo) return { success: false, error: 'Escribe qué debes hacer.' };
        const res = await this.insertar(payload);
        // Si se programó para hoy con una hora que ya pasó, o si el usuario quiere aviso inmediato,
        // el cron o AlertaTareasComponent se encargarán automáticamente.
        return res;
    }

    // ─────────────────────────────────────────────────────────────
    // Avisos al celular (WhatsApp / Correo)
    // ─────────────────────────────────────────────────────────────

    /**
     * Si una tarea repetitiva fue marcada "hecha" en un día anterior y hoy vuelve a tocar
     * según su regla (diaria, días de la semana o día del mes), se reactiva una sola vez para hoy.
     * Nunca se reactiva el mismo día en que fue completada.
     */
    private async reactivarRepetitivasDeDiasAnteriores(lista: Tarea[]): Promise<void> {
        const hoy = fechaHoyLima();
        const porReactivar = lista.filter((t) => {
            if (t.estado !== 'hecha' || t.repeticion === 'ninguna' || !t.completada_at) return false;
            const fechaHecha = fechaEnLimaDesdeIso(t.completada_at);
            if (!fechaHecha || fechaHecha >= hoy) return false;
            return correspondeRepetirEnFecha(t, hoy);
        });

        for (const t of porReactivar) {
            const { data, error } = await this.client
                .from('tarea')
                .update({
                    estado: 'pendiente',
                    fecha_limite: hoy,
                    completada_at: null,
                    completada_por: null,
                    pospuesta_hasta: null,
                    ultimo_envio_whatsapp: null,
                    ultimo_envio_email: null
                })
                .eq('idtarea', t.idtarea)
                .select()
                .single();
            if (!error && data) {
                const idx = lista.findIndex((x) => x.idtarea === t.idtarea);
                if (idx >= 0) lista[idx] = this.normalizar(data);
            }
        }
    }

    private esErrorColumnaFaltanteNotif(error: any): boolean {
        if (!error) return false;
        const msg = String(error.message || '').toLowerCase();
        const code = String(error.code || '');
        return (
            (code === '42703' || code === 'PGRST204') &&
            (msg.includes('notificar_') || msg.includes('ultimo_envio_') || msg.includes('repeticion_'))
        );
    }

    private configPorDefecto(): TareaNotificacionConfig {
        let email = '';
        try {
            const u = JSON.parse(localStorage.getItem('currentUser') || 'null');
            email = String(u?.email || '').trim();
        } catch {}
        return {
            id: 1,
            whatsapp_activo: false,
            whatsapp_telefono: '',
            email_activo: false,
            email_destino: email,
            hora_resumen: '08:30',
            ultimo_resumen_fecha: null
        };
    }

    private normalizarConfig(row: any): TareaNotificacionConfig {
        const base = this.configPorDefecto();
        return {
            id: 1,
            whatsapp_activo: Boolean(row?.whatsapp_activo),
            whatsapp_telefono: String(row?.whatsapp_telefono || ''),
            email_activo: Boolean(row?.email_activo),
            email_destino: String(row?.email_destino || base.email_destino || ''),
            hora_resumen: String(row?.hora_resumen || '08:30').slice(0, 5),
            ultimo_resumen_fecha: row?.ultimo_resumen_fecha ? String(row.ultimo_resumen_fecha).slice(0, 10) : null
        };
    }

    async cargarConfigNotificacion(): Promise<{ data: TareaNotificacionConfig; tablaNoInstalada: boolean }> {
        try {
            const { data, error } = await this.client.from('tarea_notificacion_config').select('*').eq('id', 1).maybeSingle();
            if (error) {
                if (this.esErrorTablaNoExiste(error)) {
                    return { data: this.leerConfigLocal(), tablaNoInstalada: true };
                }
                return { data: this.leerConfigLocal(), tablaNoInstalada: false };
            }
            const cfg = this.normalizarConfig(data || this.leerConfigLocal());
            this.guardarConfigLocal(cfg);
            return { data: cfg, tablaNoInstalada: false };
        } catch {
            return { data: this.leerConfigLocal(), tablaNoInstalada: true };
        }
    }

    async guardarConfigNotificacion(
        cambios: Partial<TareaNotificacionConfig>
    ): Promise<{ success: boolean; data?: TareaNotificacionConfig; tablaNoInstalada?: boolean; error?: string }> {
        const telefonoLimpio = cambios.whatsapp_telefono !== undefined ? this.normalizarTelefonoPeru(cambios.whatsapp_telefono) : undefined;
        const payload: any = {
            id: 1,
            whatsapp_activo: Boolean(cambios.whatsapp_activo),
            whatsapp_telefono: telefonoLimpio ?? null,
            email_activo: Boolean(cambios.email_activo),
            email_destino: cambios.email_destino ? String(cambios.email_destino).trim() : null,
            hora_resumen: (cambios.hora_resumen || '08:30').slice(0, 5)
        };
        const cfgLocal = this.normalizarConfig(payload);
        this.guardarConfigLocal(cfgLocal);

        try {
            const { data, error } = await this.client.from('tarea_notificacion_config').upsert(payload, { onConflict: 'id' }).select().single();
            if (error) {
                if (this.esErrorTablaNoExiste(error)) {
                    return { success: true, data: cfgLocal, tablaNoInstalada: true };
                }
                return { success: false, error: error.message };
            }
            return { success: true, data: this.normalizarConfig(data), tablaNoInstalada: false };
        } catch (err: any) {
            return { success: false, error: err?.message || 'Error guardando configuración' };
        }
    }

    normalizarTelefonoPeru(raw: string): string {
        const digitos = String(raw || '').replace(/\D/g, '');
        if (!digitos) return '';
        if (digitos.length === 9 && digitos.startsWith('9')) {
            return `51${digitos}`;
        }
        return digitos;
    }

    async invocarRecordatorios(body: Record<string, any>): Promise<RespuestaEnvioCelular> {
        try {
            const { data, error } = await this.client.functions.invoke('enviar-recordatorios-tareas', { body });
            if (error) {
                const msg = String(error.message || '');
                const esNoDesplegada =
                    msg.includes('Failed to send a request') ||
                    msg.includes('404') ||
                    msg.toLowerCase().includes('not found') ||
                    msg.toLowerCase().includes('fetch');
                return {
                    ok: false,
                    funcionNoDesplegada: esNoDesplegada,
                    error: esNoDesplegada
                        ? 'Falta desplegar la Edge Function "enviar-recordatorios-tareas" en Supabase.'
                        : msg || 'Error llamando a la función de envíos.'
                };
            }
            if (body['accion'] === 'enviar_tarea' && data?.ok) {
                this.cargar();
            }
            return data as RespuestaEnvioCelular;
        } catch (err: any) {
            return {
                ok: false,
                funcionNoDesplegada: true,
                error: err?.message || 'No se pudo conectar con la función de recordatorios.'
            };
        }
    }

    enviarTareaAlCelular(idtarea: number, forzar: boolean = true, canal: 'whatsapp' | 'email' | 'ambos' = 'ambos'): Promise<RespuestaEnvioCelular> {
        return this.invocarRecordatorios({ accion: 'enviar_tarea', idtarea, forzar, canal });
    }

    probarWhatsApp(telefono?: string): Promise<RespuestaEnvioCelular> {
        return this.invocarRecordatorios({
            accion: 'probar_whatsapp',
            telefono: telefono ? this.normalizarTelefonoPeru(telefono) : undefined
        });
    }

    probarEmail(email?: string): Promise<RespuestaEnvioCelular> {
        return this.invocarRecordatorios({
            accion: 'probar_email',
            email: email ? email.trim() : undefined
        });
    }

    enviarResumenAhora(): Promise<RespuestaEnvioCelular> {
        return this.invocarRecordatorios({ accion: 'procesar_pendientes' });
    }

    enlaceWhatsAppManual(t: Tarea, telefono?: string): string {
        const tel = this.normalizarTelefonoPeru(telefono || this.leerConfigLocal().whatsapp_telefono || '');
        const fecha = t.fecha_limite || fechaHoyLima();
        const hora = t.hora_limite ? ` a las ${t.hora_limite}` : '';
        const desc = t.descripcion ? `\n${t.descripcion}` : '';
        const texto = `🔔 Recordatorio: *${t.titulo}*\n⏰ ${fecha}${hora}${desc}`;
        return tel ? `https://wa.me/${tel}?text=${encodeURIComponent(texto)}` : `https://wa.me/?text=${encodeURIComponent(texto)}`;
    }

    private leerConfigLocal(): TareaNotificacionConfig {
        try {
            const raw = JSON.parse(localStorage.getItem(this.LOCAL_CONFIG_KEY) || 'null');
            return this.normalizarConfig(raw || {});
        } catch {
            return this.configPorDefecto();
        }
    }

    private guardarConfigLocal(cfg: TareaNotificacionConfig): void {
        try {
            localStorage.setItem(this.LOCAL_CONFIG_KEY, JSON.stringify(cfg));
        } catch {}
    }

    async actualizar(idtarea: number, cambios: Partial<Tarea>): Promise<ResultadoTarea> {
        return this.modificar(idtarea, this.construirPayload(cambios, true));
    }

    async completar(tarea: Tarea): Promise<ResultadoTarea> {
        return this.modificar(tarea.idtarea, {
            estado: 'hecha',
            completada_at: new Date().toISOString(),
            completada_por: this.usuarioActual(),
            pospuesta_hasta: null
        });
    }

    reabrir(idtarea: number): Promise<ResultadoTarea> {
        return this.modificar(idtarea, {
            estado: 'pendiente',
            completada_at: null,
            completada_por: null,
            pospuesta_hasta: null,
            ultimo_envio_whatsapp: null,
            ultimo_envio_email: null
        });
    }

    posponerHoras(idtarea: number, horas: number): Promise<ResultadoTarea> {
        const hasta = new Date(Date.now() + horas * 3600000).toISOString();
        return this.modificar(idtarea, { pospuesta_hasta: hasta });
    }

    moverAManana(idtarea: number): Promise<ResultadoTarea> {
        return this.modificar(idtarea, { fecha_limite: sumarDias(fechaHoyLima(), 1), pospuesta_hasta: null });
    }

    async eliminar(idtarea: number): Promise<ResultadoTarea> {
        if (this.modoLocal) {
            const restantes = this.leerLocal().filter((t) => t.idtarea !== idtarea);
            this.guardarLocal(restantes);
            this.tareasSubject.next(restantes);
            return { success: true };
        }
        const { error } = await this.client.from('tarea').update({ deleted: new Date().toISOString() }).eq('idtarea', idtarea);
        if (error) return { success: false, error: error.message };
        this.tareasSubject.next(this.tareasSubject.value.filter((t) => t.idtarea !== idtarea));
        return { success: true };
    }

    // ─────────────────────────────────────────────────────────────
    // Tareas guardadas solo en el navegador (antes de crear la tabla)
    // ─────────────────────────────────────────────────────────────

    contarLocalesPendientes(): number {
        return this.leerLocal().length;
    }

    async subirLocales(): Promise<{ subidas: number; error?: string }> {
        const locales = this.leerLocal();
        if (locales.length === 0) return { subidas: 0 };
        let subidas = 0;
        for (const t of locales) {
            const payload = this.construirPayload(t);
            const extra: any = {
                estado: t.estado,
                completada_at: t.completada_at ?? null,
                completada_por: t.completada_por ?? null
            };
            const { error } = await this.client.from('tarea').insert({ ...payload, ...extra });
            if (error) {
                return { subidas, error: error.message };
            }
            subidas++;
        }
        this.guardarLocal([]);
        await this.cargar();
        return { subidas };
    }

    // ─────────────────────────────────────────────────────────────
    // Persistencia interna
    // ─────────────────────────────────────────────────────────────

    private async insertar(payload: any): Promise<ResultadoTarea> {
        if (this.modoLocal) {
            const nueva: Tarea = this.normalizar({
                ...payload,
                idtarea: Date.now() + Math.floor(Math.random() * 1000),
                estado: 'pendiente',
                created_at: new Date().toISOString()
            });
            const lista = [nueva, ...this.leerLocal()];
            this.guardarLocal(lista);
            this.tareasSubject.next(lista);
            return { success: true, data: nueva };
        }

        let { data, error } = await this.client.from('tarea').insert(payload).select().single();
        if (error && this.esErrorColumnaFaltanteNotif(error)) {
            const {
                notificar_whatsapp: _w,
                notificar_email: _e,
                repeticion_dias: _rd,
                repeticion_dia_mes: _rdm,
                ...sinOpcionales
            } = payload;
            const retry = await this.client.from('tarea').insert(sinOpcionales).select().single();
            data = retry.data;
            error = retry.error;
        }
        if (error) {
            if (this.esErrorTablaNoExiste(error)) {
                this.modoLocalSubject.next(true);
                return this.insertar(payload);
            }
            return { success: false, error: error.message };
        }
        const nueva = this.normalizar(data);
        this.tareasSubject.next([nueva, ...this.tareasSubject.value.filter((t) => t.idtarea !== nueva.idtarea)]);
        return { success: true, data: nueva };
    }

    private async modificar(idtarea: number, cambios: any): Promise<ResultadoTarea> {
        if (this.modoLocal) {
            let actualizada: Tarea | undefined;
            const lista = this.leerLocal().map((t) => {
                if (t.idtarea !== idtarea) return t;
                actualizada = this.normalizar({ ...t, ...cambios, updated_at: new Date().toISOString() });
                return actualizada;
            });
            this.guardarLocal(lista);
            this.tareasSubject.next(lista);
            return actualizada ? { success: true, data: actualizada } : { success: false, error: 'Tarea no encontrada' };
        }

        let { data, error } = await this.client.from('tarea').update(cambios).eq('idtarea', idtarea).select().single();
        if (error && this.esErrorColumnaFaltanteNotif(error)) {
            const {
                notificar_whatsapp: _w,
                notificar_email: _e,
                ultimo_envio_whatsapp: _uw,
                ultimo_envio_email: _ue,
                repeticion_dias: _rd,
                repeticion_dia_mes: _rdm,
                ...sinOpcionales
            } = cambios;
            const retry = await this.client.from('tarea').update(sinOpcionales).eq('idtarea', idtarea).select().single();
            data = retry.data;
            error = retry.error;
        }
        if (error) return { success: false, error: error.message };
        const actualizada = this.normalizar(data);
        this.tareasSubject.next(this.tareasSubject.value.map((t) => (t.idtarea === idtarea ? actualizada : t)));
        return { success: true, data: actualizada };
    }

    private construirPayload(input: Partial<Tarea>, parcial: boolean = false): any {
        const out: any = {};
        const poner = (clave: string, valor: any) => {
            if (!parcial || valor !== undefined) out[clave] = valor;
        };
        const limpiar = (v: any) => {
            const s = typeof v === 'string' ? v.trim() : v;
            return s === '' || s === undefined ? null : s;
        };

        if (!parcial || input.titulo !== undefined) out.titulo = String(input.titulo ?? '').trim();
        poner('descripcion', input.descripcion === undefined ? undefined : limpiar(input.descripcion));
        poner('categoria', input.categoria === undefined && !parcial ? 'otro' : input.categoria);
        poner('prioridad', input.prioridad === undefined && !parcial ? 'media' : input.prioridad);
        poner('fecha_limite', input.fecha_limite === undefined ? (parcial ? undefined : null) : limpiar(input.fecha_limite));
        poner('hora_limite', input.hora_limite === undefined ? (parcial ? undefined : null) : limpiar(input.hora_limite));
        poner('repeticion', input.repeticion === undefined && !parcial ? 'ninguna' : input.repeticion);
        if (!parcial || input.repeticion_dias !== undefined) {
            const dias = Array.isArray(input.repeticion_dias)
                ? [...new Set(input.repeticion_dias.map(Number).filter((d) => d >= 1 && d <= 7))].sort((a, b) => a - b)
                : [];
            out.repeticion_dias = dias;
        }
        if (!parcial || input.repeticion_dia_mes !== undefined) {
            const dm = input.repeticion_dia_mes != null ? Number(input.repeticion_dia_mes) : null;
            out.repeticion_dia_mes = dm && dm >= 1 && dm <= 31 ? Math.round(dm) : null;
        }
        poner(
            'checklist',
            input.checklist === undefined
                ? parcial
                    ? undefined
                    : []
                : input.checklist.filter((c) => String(c.texto || '').trim()).map((c) => ({ texto: String(c.texto).trim(), hecho: !!c.hecho }))
        );
        poner('responsable', input.responsable === undefined ? undefined : limpiar(input.responsable));
        poner('creado_por', input.creado_por === undefined ? (parcial ? undefined : this.usuarioActual()) : input.creado_por);
        poner('pospuesta_hasta', input.pospuesta_hasta);
        if (!parcial || input.notificar_whatsapp !== undefined) {
            out.notificar_whatsapp = input.notificar_whatsapp !== undefined ? Boolean(input.notificar_whatsapp) : true;
        }
        if (!parcial || input.notificar_email !== undefined) {
            out.notificar_email = input.notificar_email !== undefined ? Boolean(input.notificar_email) : true;
        }

        // Una hora o una repetición necesitan una fecha: por defecto, hoy
        if (!parcial && (out.hora_limite || (out.repeticion && out.repeticion !== 'ninguna')) && !out.fecha_limite) {
            out.fecha_limite = fechaHoyLima();
        }
        // Cambiar fecha/hora o regla de repetición vuelve a activar los avisos (en pantalla y al celular)
        if (
            parcial &&
            (input.fecha_limite !== undefined ||
                input.hora_limite !== undefined ||
                input.repeticion !== undefined ||
                input.repeticion_dias !== undefined ||
                input.repeticion_dia_mes !== undefined) &&
            input.pospuesta_hasta === undefined
        ) {
            out.pospuesta_hasta = null;
            out.ultimo_envio_whatsapp = null;
            out.ultimo_envio_email = null;
        }
        return out;
    }

    private normalizar(row: any): Tarea {
        let checklist: ChecklistItem[] = [];
        try {
            const raw = typeof row.checklist === 'string' ? JSON.parse(row.checklist) : row.checklist;
            if (Array.isArray(raw)) {
                checklist = raw.map((c: any) => ({ texto: String(c?.texto ?? ''), hecho: !!c?.hecho }));
            }
        } catch {}
        const repDias = Array.isArray(row.repeticion_dias)
            ? row.repeticion_dias.map(Number).filter((d: number) => d >= 1 && d <= 7)
            : [];
        return {
            idtarea: Number(row.idtarea),
            titulo: String(row.titulo ?? ''),
            descripcion: row.descripcion ?? null,
            categoria: (row.categoria || 'otro') as CategoriaTarea,
            prioridad: (row.prioridad || 'media') as PrioridadTarea,
            fecha_limite: row.fecha_limite ? String(row.fecha_limite).slice(0, 10) : null,
            hora_limite: row.hora_limite ? String(row.hora_limite).slice(0, 5) : null,
            repeticion: (row.repeticion || 'ninguna') as RepeticionTarea,
            repeticion_dias: repDias,
            repeticion_dia_mes: row.repeticion_dia_mes != null ? Number(row.repeticion_dia_mes) : null,
            checklist,
            estado: (row.estado || 'pendiente') as EstadoTarea,
            responsable: row.responsable ?? null,
            creado_por: row.creado_por ?? null,
            completada_at: row.completada_at ?? null,
            completada_por: row.completada_por ?? null,
            pospuesta_hasta: row.pospuesta_hasta ?? null,
            notificar_whatsapp: row.notificar_whatsapp !== undefined ? Boolean(row.notificar_whatsapp) : true,
            notificar_email: row.notificar_email !== undefined ? Boolean(row.notificar_email) : true,
            ultimo_envio_whatsapp: row.ultimo_envio_whatsapp ?? null,
            ultimo_envio_email: row.ultimo_envio_email ?? null,
            created_at: row.created_at,
            updated_at: row.updated_at
        };
    }

    private leerLocal(): Tarea[] {
        try {
            const raw = JSON.parse(localStorage.getItem(this.LOCAL_KEY) || '[]');
            return Array.isArray(raw) ? raw.map((r: any) => this.normalizar(r)) : [];
        } catch {
            return [];
        }
    }

    private guardarLocal(lista: Tarea[]): void {
        try {
            localStorage.setItem(this.LOCAL_KEY, JSON.stringify(lista));
        } catch {}
    }
}
