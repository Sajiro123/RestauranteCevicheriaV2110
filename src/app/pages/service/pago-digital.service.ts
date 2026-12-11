import { Injectable } from '@angular/core';
import { BehaviorSubject, Observable, Subject, Subscription, interval } from 'rxjs';
import { map } from 'rxjs/operators';
import { environment } from '../../../environments/environment';
import { SupabaseService } from '../../services/supabase.service';

export type MetodoPagoDigital = 'yape' | 'plin' | 'interbank' | 'otro';
export type EstadoPagoDigital = 'pendiente' | 'asignado' | 'descartado';

export interface PagoDigitalNotificacion {
    id: number;
    fecha: string;
    monto: number;
    metodo: MetodoPagoDigital;
    origen: string;
    remitente: string;
    mensaje_original?: string | null;
    codigo_seguridad?: string | null;
    estado: EstadoPagoDigital;
    idpedido?: number | null;
    numero_mesa?: string | null;
    asignado_por?: string | null;
    asignado_at?: string | null;
    created_at: string;
    updated_at?: string;
}

@Injectable({
    providedIn: 'root'
})
export class PagoDigitalService {
    readonly WEBHOOK_TOKEN = 'willy_pagos_2026';

    private pagosHoySubject = new BehaviorSubject<PagoDigitalNotificacion[]>([]);
    private nuevoPagoSubject = new Subject<PagoDigitalNotificacion>();
    private tablaNoInstaladaSubject = new BehaviorSubject<boolean>(false);
    private conectadoRealtimeSubject = new BehaviorSubject<boolean>(false);

    readonly pagosHoy$: Observable<PagoDigitalNotificacion[]> = this.pagosHoySubject.asObservable();
    readonly pagosPendientes$: Observable<PagoDigitalNotificacion[]> = this.pagosHoy$.pipe(
        map((lista) => lista.filter((p) => p.estado === 'pendiente'))
    );
    readonly nuevoPago$: Observable<PagoDigitalNotificacion> = this.nuevoPagoSubject.asObservable();
    readonly tablaNoInstalada$: Observable<boolean> = this.tablaNoInstaladaSubject.asObservable();
    readonly conectadoRealtime$: Observable<boolean> = this.conectadoRealtimeSubject.asObservable();

    private realtimeChannel: any = null;
    private pollSub: Subscription | null = null;
    private idsVistos = new Set<number>();
    private cargaInicialCompleta = false;
    private monitoreoActivo = false;
    private listenersCount = 0;

    constructor(private supabaseService: SupabaseService) {}

    get webhookRpcUrl(): string {
        return `${environment.supabaseUrl}/rest/v1/rpc/registrar_pago_digital_webhook`;
    }

    get supabaseAnonKey(): string {
        return environment.supabaseAnonKey;
    }

    get pagosHoySnapshot(): PagoDigitalNotificacion[] {
        return this.pagosHoySubject.value;
    }

    get pagosPendientesSnapshot(): PagoDigitalNotificacion[] {
        return this.pagosHoySubject.value.filter((p) => p.estado === 'pendiente');
    }

    iniciarMonitoreo(): void {
        this.listenersCount++;
        if (this.monitoreoActivo) {
            this.cargarPagosHoy(false);
            return;
        }
        this.monitoreoActivo = true;
        this.cargarPagosHoy(true);
        this.suscribirRealtime();

        this.pollSub = interval(5000).subscribe(() => {
            if (typeof document === 'undefined' || document.visibilityState === 'visible') {
                if (!this.tablaNoInstaladaSubject.value) {
                    this.cargarPagosHoy(false);
                }
            }
        });
    }

    detenerMonitoreo(): void {
        this.listenersCount = Math.max(0, this.listenersCount - 1);
        if (this.listenersCount > 0) return;

        this.monitoreoActivo = false;
        this.conectadoRealtimeSubject.next(false);
        if (this.pollSub) {
            this.pollSub.unsubscribe();
            this.pollSub = null;
        }
        if (this.realtimeChannel) {
            try {
                this.supabaseService.client.removeChannel(this.realtimeChannel);
            } catch {
                try {
                    this.realtimeChannel.unsubscribe?.();
                } catch {}
            }
            this.realtimeChannel = null;
        }
    }

    private suscribirRealtime(): void {
        try {
            if (this.realtimeChannel) {
                this.supabaseService.client.removeChannel(this.realtimeChannel);
            }
            this.realtimeChannel = this.supabaseService.client
                .channel('pagos-digitales-live')
                .on(
                    'postgres_changes',
                    {
                        event: '*',
                        schema: 'public',
                        table: 'pago_digital_notificacion'
                    },
                    (payload: any) => {
                        if (payload?.eventType === 'INSERT' && payload?.new) {
                            const nuevo = this.normalizar(payload.new);
                            this.incorporarYNotificarSiEsNuevo(nuevo);
                        }
                        this.cargarPagosHoy(false);
                    }
                )
                .subscribe((status: string) => {
                    this.conectadoRealtimeSubject.next(status === 'SUBSCRIBED');
                });
        } catch (err) {
            console.warn('[PagoDigitalService] Error iniciando Realtime:', err);
            this.conectadoRealtimeSubject.next(false);
        }
    }

    async cargarPagosHoy(esInicial: boolean = false): Promise<PagoDigitalNotificacion[]> {
        try {
            const fechaHoy = await this.supabaseService.getFechaPeruHoy();
            const { data, error } = await this.supabaseService.client
                .from('pago_digital_notificacion')
                .select('*')
                .eq('fecha', fechaHoy)
                .order('created_at', { ascending: false })
                .limit(100);

            if (error) {
                const msg = `${error.code || ''} ${error.message || ''}`.toLowerCase();
                if (msg.includes('42p01') || msg.includes('pgrst205') || msg.includes('does not exist') || msg.includes('could not find the table')) {
                    this.tablaNoInstaladaSubject.next(true);
                    return this.pagosHoySubject.value;
                }
                console.warn('[PagoDigitalService] Error cargando pagos digitales:', error);
                return this.pagosHoySubject.value;
            }

            this.tablaNoInstaladaSubject.next(false);
            const lista = (data || []).map((row: any) => this.normalizar(row));

            if (esInicial || !this.cargaInicialCompleta) {
                lista.forEach((p) => this.idsVistos.add(p.id));
                this.cargaInicialCompleta = true;
            } else {
                const nuevosPendientes = lista.filter((p) => p.estado === 'pendiente' && !this.idsVistos.has(p.id));
                // Emitir del más antiguo al más reciente para mantener orden cronológico
                [...nuevosPendientes].reverse().forEach((p) => {
                    this.idsVistos.add(p.id);
                    this.nuevoPagoSubject.next(p);
                });
            }

            this.pagosHoySubject.next(lista);
            return lista;
        } catch (err) {
            console.warn('[PagoDigitalService] Excepción cargando pagos digitales:', err);
            return this.pagosHoySubject.value;
        }
    }

    private incorporarYNotificarSiEsNuevo(pago: PagoDigitalNotificacion): void {
        if (!this.idsVistos.has(pago.id)) {
            this.idsVistos.add(pago.id);
            const actuales = this.pagosHoySubject.value.filter((p) => p.id !== pago.id);
            this.pagosHoySubject.next([pago, ...actuales]);
            if (pago.estado === 'pendiente') {
                this.nuevoPagoSubject.next(pago);
            }
        }
    }

    async registrarPagoViaWebhook(payload: {
        texto?: string;
        monto?: number | null;
        remitente?: string;
        origen?: string;
        metodo?: MetodoPagoDigital | null;
    }): Promise<{ success: boolean; data?: any; error?: string; tablaNoInstalada?: boolean }> {
        try {
            const { data, error } = await this.supabaseService.client.rpc('registrar_pago_digital_webhook', {
                p_texto: payload.texto ?? null,
                p_monto: payload.monto ?? null,
                p_remitente: payload.remitente ?? null,
                p_origen: payload.origen ?? 'Interbank Negocios',
                p_metodo: payload.metodo ?? null,
                p_token: this.WEBHOOK_TOKEN
            });

            if (error) {
                const msg = `${error.code || ''} ${error.message || ''}`.toLowerCase();
                if (msg.includes('42883') || msg.includes('pgrst202') || msg.includes('could not find the function')) {
                    this.tablaNoInstaladaSubject.next(true);
                    return {
                        success: false,
                        tablaNoInstalada: true,
                        error: 'Falta ejecutar la migración SQL en Supabase para habilitar la tabla y el webhook.'
                    };
                }
                return { success: false, error: error.message };
            }

            if (data && data.ok === false) {
                return { success: false, error: data.error || 'No se pudo registrar el pago.' };
            }

            await this.cargarPagosHoy(false);
            return { success: true, data };
        } catch (err: any) {
            return { success: false, error: err?.message || 'Error al registrar notificación de pago.' };
        }
    }

    async asignarPagosAPedido(
        pagoIds: number[],
        idpedido: number,
        numeroMesa: string,
        asignadoPor: string
    ): Promise<{ success: boolean; error?: any }> {
        if (!pagoIds || pagoIds.length === 0) {
            return { success: true };
        }
        try {
            const ahora = new Date().toISOString();
            const { error } = await this.supabaseService.client
                .from('pago_digital_notificacion')
                .update({
                    estado: 'asignado',
                    idpedido,
                    numero_mesa: String(numeroMesa ?? ''),
                    asignado_por: asignadoPor || 'Caja',
                    asignado_at: ahora
                })
                .in('id', pagoIds);

            if (!error) {
                const actualizado = this.pagosHoySubject.value.map((p) =>
                    pagoIds.includes(p.id)
                        ? {
                              ...p,
                              estado: 'asignado' as EstadoPagoDigital,
                              idpedido,
                              numero_mesa: String(numeroMesa ?? ''),
                              asignado_por: asignadoPor || 'Caja',
                              asignado_at: ahora
                          }
                        : p
                );
                this.pagosHoySubject.next(actualizado);
            }

            return { success: !error, error };
        } catch (error) {
            return { success: false, error };
        }
    }

    async actualizarEstadoPago(pagoId: number, estado: EstadoPagoDigital): Promise<{ success: boolean; error?: any }> {
        return this.actualizarEstadoPagos([pagoId], estado);
    }

    async actualizarEstadoPagos(pagoIds: number[], estado: EstadoPagoDigital): Promise<{ success: boolean; error?: any }> {
        if (!pagoIds || pagoIds.length === 0) {
            return { success: true };
        }
        try {
            const updatePayload: any = { estado };
            if (estado === 'pendiente') {
                updatePayload.idpedido = null;
                updatePayload.numero_mesa = null;
                updatePayload.asignado_por = null;
                updatePayload.asignado_at = null;
            }

            const { error } = await this.supabaseService.client
                .from('pago_digital_notificacion')
                .update(updatePayload)
                .in('id', pagoIds);

            if (!error) {
                const actualizado = this.pagosHoySubject.value.map((p) =>
                    pagoIds.includes(p.id)
                        ? {
                              ...p,
                              ...updatePayload
                          }
                        : p
                );
                this.pagosHoySubject.next(actualizado);
            }

            return { success: !error, error };
        } catch (error) {
            return { success: false, error };
        }
    }

    /** Mapea el método de notificación a la columna de cobro del pedido ('yape' o 'plin'). */
    obtenerCampoCobroPedido(metodo: MetodoPagoDigital): 'yape' | 'plin' {
        if (metodo === 'plin' || metodo === 'interbank') {
            return 'plin';
        }
        return 'yape';
    }

    private normalizar(row: any): PagoDigitalNotificacion {
        let remitente = (row.remitente || 'Cliente').trim();
        const msg = String(row.mensaje_original || '').trim();
        if ((!remitente || remitente === 'Cliente') && msg) {
            const m1 = msg.match(/(?:Yape!?\s*)?([A-Za-zÁÉÍÓÚáéíóúÑñ][A-Za-zÁÉÍÓÚáéíóúÑñ\s.*]{1,50}?)\s+te\s+envi[oó]/i);
            const m2 = msg.match(/(?:de|por parte de)\s+([A-Za-zÁÉÍÓÚáéíóúÑñ][A-Za-zÁÉÍÓÚáéíóúÑñ\s.*]{1,50}?)(?:\s+(?:por|el|a las|con|en|\.)|$)/i);
            const match = (m1 && m1[1]) || (m2 && m2[1]);
            if (match && match.trim()) {
                remitente = match.trim();
            }
        }

        return {
            id: Number(row.id),
            fecha: String(row.fecha || '').slice(0, 10),
            monto: Number(row.monto) || 0,
            metodo: (row.metodo || 'yape') as MetodoPagoDigital,
            origen: row.origen || 'Interbank Negocios',
            remitente,
            mensaje_original: row.mensaje_original ?? null,
            codigo_seguridad: row.codigo_seguridad ?? null,
            estado: (row.estado || 'pendiente') as EstadoPagoDigital,
            idpedido: row.idpedido != null ? Number(row.idpedido) : null,
            numero_mesa: row.numero_mesa ?? null,
            asignado_por: row.asignado_por ?? null,
            asignado_at: row.asignado_at ?? null,
            created_at: row.created_at || new Date().toISOString(),
            updated_at: row.updated_at
        };
    }
}
