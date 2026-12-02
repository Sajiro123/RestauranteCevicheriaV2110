import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';

export interface SaasAuthData {
    token: string;
    tipoToken: string;
    usuarioId: string;
    email: string;
    tenantId: string;
    subdominio: string;
    nombreComercial: string;
    verticalId: string;
    planId: string;
    esPropietario: boolean;
    esSuperadmin: boolean;
    dbHost: string;
    rolCodigo: string;
    rolNombre: string;
    nombreCompleto: string;
    nroColegiatura?: string | null;
    pinSeguridad?: string;
    acciones: string[];
    sessionToken?: string;
}

export interface SaasApiResponse<T> {
    success: boolean;
    message: string;
    data: T;
    timestamp?: string;
}

export interface SaasUsuarioNegocio {
    id: string;
    usuarioId?: string;
    negocioId: string;
    negocioNombre?: string;
    email: string;
    pinSeguridad?: string;
    estaActivo: boolean;
    esMaster?: boolean;
    perfilCodigo: string;
    perfilNombre: string;
    acciones?: string[];
    personaId?: string;
    tipoDocumento?: string;
    numeroDocumento?: string;
    nombres?: string;
    apellidos?: string;
    nombreCompleto?: string;
    telefono?: string;
    direccion?: string;
    nroColegiatura?: string | null;
    tieneUsuario?: boolean;
    fechanacimiento?: string;
}

export interface CrearUsuarioRequest {
    negocioId?: string;
    perfilCodigo: string;
    email?: string | null;
    password?: string;
    pinSeguridad?: string;
    estaActivo?: boolean;
    tipoDocumento?: string;
    numeroDocumento?: string;
    nombres?: string;
    apellidos?: string;
    telefono?: string;
    direccion?: string;
    fechanacimiento?: string | null;
    tieneUsuario?: boolean;
}

@Injectable({
    providedIn: 'root'
})
export class SaasMasterService {
    private readonly apiUrl = environment.saasMasterApiUrl || 'http://localhost:8081/api/v1';
    public readonly tenantId = environment.defaultTenantId || 'a0000000-0000-0000-0000-000000000004';
    public readonly defaultDomain = environment.defaultEmailDomain || '@willys.com';

    constructor(private http: HttpClient) {}

    /**
     * Resuelve el email a partir de un username o email
     * Ej: 'alex' -> 'alex@willys.com'
     */
    public resolveEmail(identifier: string): string {
        const trimmed = (identifier || '').trim();
        if (!trimmed) return '';
        if (trimmed.includes('@')) {
            return trimmed.toLowerCase();
        }
        return `${trimmed}${this.defaultDomain}`.toLowerCase();
    }

    /**
     * Autenticación central en SaaS Master API
     */
    async login(usernameOrEmail: string, password: string): Promise<SaasApiResponse<SaasAuthData>> {
        const email = this.resolveEmail(usernameOrEmail);

        try {
            const response = await firstValueFrom(
                this.http.post<SaasApiResponse<SaasAuthData>>(`${this.apiUrl}/auth/login`, {
                    email,
                    password
                })
            );
            return response;
        } catch (error: any) {
            console.error('[SaasMasterService] Error de login:', error);
            const msg = error?.error?.message || error?.message || 'Error al conectar con SaaS Master API';
            throw new Error(msg);
        }
    }

    /**
     * Listar colaboradores del negocio desde SaaS Master
     */
    async getUsuariosNegocio(negocioId?: string): Promise<SaasUsuarioNegocio[]> {
        const id = negocioId || this.tenantId;
        try {
            const res = await firstValueFrom(
                this.http.get<SaasApiResponse<SaasUsuarioNegocio[]>>(`${this.apiUrl}/usuarios-negocio`, {
                    params: { negocioId: id }
                })
            );
            return res.data || [];
        } catch (error) {
            console.error('[SaasMasterService] Error al listar usuarios:', error);
            throw error;
        }
    }

    /**
     * Listar perfiles/roles disponibles en SaaS Master
     */
    async getPerfiles(negocioId?: string): Promise<any[]> {
        const id = negocioId || this.tenantId;
        try {
            const res = await firstValueFrom(
                this.http.get<SaasApiResponse<any[]>>(`${this.apiUrl}/usuarios-negocio/perfiles`, {
                    params: { negocioId: id }
                })
            );
            const todos = res.data || [];
            // Filtrar perfiles: excluir perfiles de farmacia y conservar exclusivamente perfiles del restaurante
            const perfilesNegocio = todos.filter((p: any) => {
                const cod = (p.codigo || '').toUpperCase();
                const nom = (p.nombre || '').toUpperCase();
                const desc = (p.descripcion || '').toUpperCase();
                const esFarmacia = cod.includes('FARMAC') || cod.includes('DISPENS') || cod.includes('QUIMICO') || cod.includes('BOTICA') ||
                                   nom.includes('FARMAC') || nom.includes('QUÍMICO') || nom.includes('QUIMICO') || nom.includes('DISPENSADOR') ||
                                   desc.includes('DIGEMID') || desc.includes('PSICOTRÓPICOS') || desc.includes('LABORATORIOS');
                return !esFarmacia;
            });
            return perfilesNegocio;
        } catch (error) {
            console.error('[SaasMasterService] Error al listar perfiles:', error);
            throw error;
        }
    }

    /**
     * Crear usuario y persona en SaaS Master
     */
    async crearUsuario(request: CrearUsuarioRequest): Promise<SaasUsuarioNegocio> {
        const payload = {
            ...request,
            negocioId: request.negocioId || this.tenantId
        };
        try {
            const res = await firstValueFrom(
                this.http.post<SaasApiResponse<SaasUsuarioNegocio>>(`${this.apiUrl}/usuarios-negocio`, payload)
            );
            return res.data;
        } catch (error: any) {
            console.error('[SaasMasterService] Error al crear usuario:', error);
            const msg = error?.error?.message || error?.message || 'Error al crear usuario en SaaS Master';
            throw new Error(msg);
        }
    }

    /**
     * Actualizar usuario y persona en SaaS Master
     */
    async actualizarUsuario(id: string, request: Partial<CrearUsuarioRequest>): Promise<SaasUsuarioNegocio> {
        const payload = {
            ...request,
            negocioId: request.negocioId || this.tenantId
        };
        try {
            const res = await firstValueFrom(
                this.http.put<SaasApiResponse<SaasUsuarioNegocio>>(`${this.apiUrl}/usuarios-negocio/${id}`, payload)
            );
            return res.data;
        } catch (error: any) {
            console.error('[SaasMasterService] Error al actualizar usuario:', error);
            const msg = error?.error?.message || error?.message || 'Error al actualizar usuario en SaaS Master';
            throw new Error(msg);
        }
    }

    /**
     * Activar o desactivar usuario en SaaS Master
     */
    async cambiarEstado(id: string, activo: boolean): Promise<void> {
        try {
            await firstValueFrom(
                this.http.patch<SaasApiResponse<string>>(`${this.apiUrl}/usuarios-negocio/${id}/estado`, null, {
                    params: { activo: activo.toString() }
                })
            );
        } catch (error: any) {
            console.error('[SaasMasterService] Error al cambiar estado de usuario:', error);
            const msg = error?.error?.message || error?.message || 'Error al cambiar estado';
            throw new Error(msg);
        }
    }

    /**
     * Eliminar usuario en SaaS Master
     */
    async eliminarUsuario(id: string): Promise<void> {
        try {
            await firstValueFrom(
                this.http.delete<SaasApiResponse<string>>(`${this.apiUrl}/usuarios-negocio/${id}`)
            );
        } catch (error: any) {
            console.error('[SaasMasterService] Error al eliminar usuario:', error);
            const msg = error?.error?.message || error?.message || 'Error al eliminar usuario';
            throw new Error(msg);
        }
    }

    /**
     * Valida en SaaS Master que el JWT y el session_token sigan activos (sesión única).
     * Retorna null si no hubo respuesta de red para no cerrar sesión por microcortes.
     */
    async validateSession(token: string): Promise<{ valid: boolean; reason?: string } | null> {
        if (!token) return null;
        try {
            const res = await firstValueFrom(
                this.http.get<SaasApiResponse<{ valid: boolean; reason?: string }>>(`${this.apiUrl}/auth/validate`, {
                    headers: { Authorization: `Bearer ${token}` }
                })
            );
            return res?.data ?? null;
        } catch {
            return null;
        }
    }

    /**
     * Consultar estado y plan del negocio (Tenant)
     */
    async getTenantBySubdomain(subdominio: string): Promise<any | null> {
        try {
            const res = await firstValueFrom(
                this.http.get<SaasApiResponse<any>>(`${this.apiUrl}/tenants/subdomain/${subdominio}`)
            );
            return res.data || null;
        } catch (error) {
            console.warn('[SaasMasterService] No se pudo verificar estado del tenant en SaaS Master:', error);
            return null;
        }
    }
}
