import { CommonModule } from '@angular/common';
import { ChangeDetectorRef, Component, Input, OnDestroy, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription, interval } from 'rxjs';
import { AuthService } from '../../../../services/auth.service';
import {
    MetodoPagoDigital,
    PagoDigitalNotificacion,
    PagoDigitalService
} from '../../../service/pago-digital.service';

export interface PedidoAbiertoResumen {
    idpedido: number;
    mesa: string;
    cliente?: string;
    total: number;
}

const STORAGE_VOZ_KEY = 'pagos_voz_activa';

@Component({
    selector: 'app-notificaciones-pagos',
    standalone: true,
    imports: [CommonModule, FormsModule],
    template: `
        <!-- 1. BANNERS EMERGENTES EN TIEMPO REAL (ESQUINA INFERIOR IZQUIERDA) -->
        <div class="pagos-toast-stack" *ngIf="alertasActivas.length > 0">
            <div *ngFor="let alerta of alertasActivas" class="pago-toast animate-slide-up">
                <div class="pago-toast__top">
                    <div class="pago-toast__badge" [ngClass]="'badge--' + alerta.pago.metodo">
                        <span>{{ getEtiquetaOrigen(alerta.pago) }}</span>
                    </div>
                    <span class="pago-toast__time">{{ getTiempoRelativo(alerta.pago.created_at) }}</span>
                    <button type="button" class="pago-toast__close" (click)="cerrarAlerta(alerta.pago.id)" title="Cerrar aviso">
                        <i class="pi pi-times"></i>
                    </button>
                </div>

                <div class="pago-toast__amount">S/ {{ alerta.pago.monto | number: '1.2-2' }}</div>
                <div class="pago-toast__sender">{{ alerta.pago.remitente }}</div>
                <div class="pago-toast__code" *ngIf="alerta.pago.codigo_seguridad">
                    Operación ···{{ alerta.pago.codigo_seguridad }}
                </div>

                <!-- Recomendación informativa contra mesas abiertas (sin asociar) -->
                <div class="pago-toast__match" *ngIf="obtenerMesasCoincidentes(alerta.pago.monto) as matches">
                    <div *ngIf="matches.length > 0" class="match-info-pill">
                        Coincide con la cuenta de {{ formatearNombresMesas(matches) }}
                    </div>
                    <div *ngIf="matches.length === 0 && pedidosAbiertos.length > 0" class="match-warn-pill">
                        Monto distinto a las mesas abiertas (posible pago parcial o mixto)
                    </div>
                </div>
            </div>
        </div>

        <!-- 2. CONTENIDO DEL PANEL LATERAL DERECHO (DENTRO DEL ASIDE UNIFICADO) -->
        <div class="flex flex-col h-full bg-[#141312] text-stone-100">
            <!-- Barra superior de controles + tabs -->
            <div class="px-3 py-2 border-b border-stone-800/80 flex items-center justify-between gap-2 bg-[#111113]">
                <div class="flex items-center gap-1.5">
                    <button type="button"
                        class="px-2 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer border"
                        [ngClass]="tabActiva === 'pendientes'
                            ? 'bg-stone-800 text-white border-stone-700'
                            : 'bg-transparent text-stone-400 border-transparent hover:text-stone-200'"
                        (click)="tabActiva = 'pendientes'">
                        Pendientes ({{ pagosPendientes.length }})
                    </button>
                    <button type="button"
                        class="px-2 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer border"
                        [ngClass]="tabActiva === 'asignados'
                            ? 'bg-stone-800 text-white border-stone-700'
                            : 'bg-transparent text-stone-400 border-transparent hover:text-stone-200'"
                        (click)="tabActiva = 'asignados'">
                        Asignados ({{ pagosAsignados.length }})
                    </button>
                </div>

                <div class="flex items-center gap-1">
                    <button type="button"
                        class="w-7 h-7 rounded-lg hover:bg-white/10 text-stone-400 hover:text-white flex items-center justify-center cursor-pointer border border-stone-800 bg-stone-900 transition-colors"
                        [ngClass]="{ '!text-emerald-400 !border-emerald-500/40': vozActiva }"
                        (click)="toggleVoz()"
                        [title]="vozActiva ? 'Voz activada' : 'Activar voz'">
                        <i [class]="vozActiva ? 'pi pi-volume-up text-xs' : 'pi pi-volume-off text-xs'"></i>
                    </button>
                    <button type="button"
                        class="w-7 h-7 rounded-lg hover:bg-white/10 text-stone-400 hover:text-white flex items-center justify-center cursor-pointer border border-stone-800 bg-stone-900 transition-colors"
                        (click)="refrescar()"
                        title="Actualizar pagos">
                        <i class="pi pi-refresh text-xs" [class.pi-spin]="refrescando"></i>
                    </button>
                </div>
            </div>

            <!-- Lista de tarjetas -->
            <div class="flex-1 overflow-y-auto p-2.5 space-y-2.5 custom-scrollbar">
                <!-- TAB 1: PENDIENTES -->
                <ng-container *ngIf="tabActiva === 'pendientes'">
                    <!-- Acción rápida de administrador para descartar varios pendientes -->
                    <div *ngIf="esAdminEfectivo && pagosPendientes.length > 1"
                        class="flex items-center justify-between gap-2 px-1 pb-0.5">
                        <span class="text-[10.5px] font-semibold text-stone-400">
                            {{ pagosPendientes.length }} sin asignar
                        </span>
                        <ng-container *ngIf="!confirmandoDescartarTodos; else confirmTodosTpl">
                            <button type="button"
                                class="btn-discard"
                                [disabled]="descartandoTodos"
                                (click)="confirmandoDescartarTodos = true">
                                <i class="pi pi-trash text-[10px]"></i>
                                <span>Descartar todos</span>
                            </button>
                        </ng-container>
                        <ng-template #confirmTodosTpl>
                            <div class="flex items-center gap-1">
                                <span class="text-[10px] font-bold text-rose-300">¿Descartar todos?</span>
                                <button type="button"
                                    class="btn-discard-confirm"
                                    [disabled]="descartandoTodos"
                                    (click)="descartarTodosPendientes()">
                                    {{ descartandoTodos ? '...' : 'Sí' }}
                                </button>
                                <button type="button"
                                    class="btn-discard-cancel"
                                    [disabled]="descartandoTodos"
                                    (click)="confirmandoDescartarTodos = false">
                                    No
                                </button>
                            </div>
                        </ng-template>
                    </div>

                    <div *ngFor="let pago of pagosPendientes" class="pago-dark-card" [ngClass]="'card-accent--' + pago.metodo">
                        <div class="pago-dark-card__top">
                            <span class="pago-toast__badge" [ngClass]="'badge--' + pago.metodo">
                                {{ getEtiquetaOrigen(pago) }}
                            </span>
                            <span class="pago-dark-card__op">
                                {{ formatearHora(pago.created_at) }}<ng-container *ngIf="pago.codigo_seguridad"> · Op. #{{ pago.codigo_seguridad }}</ng-container>
                            </span>
                            <span class="pago-time-pill">
                                <i class="pi pi-clock text-[10px]"></i>
                                {{ getTiempoRelativo(pago.created_at) }}
                            </span>
                        </div>

                        <div class="pago-dark-card__amount">S/ {{ pago.monto | number: '1.2-2' }}</div>
                        <div class="pago-dark-card__sender">
                            <span class="sender-prefix">De:</span> {{ pago.remitente }}
                        </div>

                        <!-- Recomendación informativa (sin asociar) -->
                        <div *ngIf="obtenerMesasCoincidentes(pago.monto) as matches" class="mt-2.5">
                            <div *ngIf="matches.length > 0" class="match-info-pill">
                                Coincide con la cuenta de {{ formatearNombresMesas(matches) }}
                            </div>
                            <div *ngIf="matches.length === 0 && pedidosAbiertos.length > 0" class="match-warn-pill">
                                Monto distinto a las mesas abiertas
                            </div>
                        </div>

                        <!-- Acción exclusiva para Administrador: descartar notificación -->
                        <div *ngIf="esAdminEfectivo" class="mt-2.5 pt-2 border-t border-stone-800/80 flex items-center justify-end gap-1.5">
                            <ng-container *ngIf="confirmandoDescartarId !== pago.id; else confirmSingleTpl">
                                <button type="button"
                                    class="btn-discard"
                                    [disabled]="estaDescartando(pago.id)"
                                    (click)="solicitarDescartar(pago.id)"
                                    title="Descartar esta notificación de pago">
                                    <i class="pi pi-ban text-[10px]"></i>
                                    <span>Descartar</span>
                                </button>
                            </ng-container>
                            <ng-template #confirmSingleTpl>
                                <span class="text-[10.5px] font-bold text-rose-300 mr-auto">¿Descartar pago?</span>
                                <button type="button"
                                    class="btn-discard-confirm"
                                    [disabled]="estaDescartando(pago.id)"
                                    (click)="confirmarDescartar(pago.id)">
                                    {{ estaDescartando(pago.id) ? '...' : 'Sí, descartar' }}
                                </button>
                                <button type="button"
                                    class="btn-discard-cancel"
                                    [disabled]="estaDescartando(pago.id)"
                                    (click)="cancelarDescartar()">
                                    No
                                </button>
                            </ng-template>
                        </div>
                    </div>

                    <div *ngIf="pagosPendientes.length === 0"
                        class="flex flex-col items-center justify-center text-center py-12 px-3 select-none">
                        <div class="w-11 h-11 rounded-2xl bg-stone-800/90 text-emerald-400 flex items-center justify-center mb-2.5">
                            <i class="pi pi-check-circle text-lg"></i>
                        </div>
                        <strong class="text-xs font-extrabold text-stone-200 mb-0.5">Sin pagos pendientes</strong>
                        <span class="text-[11px] text-stone-400 leading-snug">
                            Aquí aparecerán los Yape / Plin / Interbank apenas lleguen
                        </span>
                    </div>

                    <!-- Historial colapsable de descartados hoy (solo Administrador) -->
                    <div *ngIf="esAdminEfectivo && pagosDescartados.length > 0" class="pt-2 border-t border-stone-800/80">
                        <button type="button"
                            class="w-full flex items-center justify-between px-2 py-1.5 rounded-lg text-[11px] font-bold text-stone-400 hover:text-stone-200 hover:bg-white/5 transition-colors cursor-pointer border-0 bg-transparent"
                            (click)="mostrarDescartados = !mostrarDescartados">
                            <span class="flex items-center gap-1.5">
                                <i class="pi pi-eye-slash text-[10px]"></i>
                                Descartados hoy ({{ pagosDescartados.length }})
                            </span>
                            <i class="pi text-[10px]" [ngClass]="mostrarDescartados ? 'pi-chevron-up' : 'pi-chevron-down'"></i>
                        </button>

                        <div *ngIf="mostrarDescartados" class="mt-2 space-y-2">
                            <div *ngFor="let pago of pagosDescartados" class="pago-dark-card pago-dark-card--discarded">
                                <div class="pago-dark-card__top">
                                    <span class="pago-toast__badge" [ngClass]="'badge--' + pago.metodo">
                                        {{ getEtiquetaOrigen(pago) }}
                                    </span>
                                    <span class="discarded-pill">Descartado</span>
                                </div>
                                <div class="flex items-baseline justify-between gap-2 mt-1">
                                    <span class="text-base font-black text-stone-300 line-through tabular-nums">
                                        S/ {{ pago.monto | number: '1.2-2' }}
                                    </span>
                                    <span class="pago-dark-card__time">{{ formatearHora(pago.created_at) }}</span>
                                </div>
                                <div class="pago-dark-card__sender">{{ pago.remitente }}</div>
                                <div class="mt-2 pt-1.5 border-t border-stone-800 flex justify-end">
                                    <button type="button" class="btn-restore" (click)="restaurarAPendiente(pago.id)">
                                        <i class="pi pi-undo"></i> Devolver a pendientes
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                </ng-container>

                <!-- TAB 2: ASIGNADOS HOY -->
                <ng-container *ngIf="tabActiva === 'asignados'">
                    <div *ngFor="let pago of pagosAsignados" class="pago-dark-card pago-dark-card--assigned">
                        <div class="pago-dark-card__top">
                            <span class="pago-toast__badge" [ngClass]="'badge--' + pago.metodo">
                                {{ getEtiquetaOrigen(pago) }}
                            </span>
                            <span class="assigned-pill">
                                {{ pago.numero_mesa === '0' ? 'Delivery' : 'Mesa ' + (pago.numero_mesa || '-') }} · #{{ pago.idpedido }}
                            </span>
                        </div>
                        <div class="flex items-baseline justify-between gap-2 mt-1">
                            <span class="text-xl font-black text-white tabular-nums">
                                S/ {{ pago.monto | number: '1.2-2' }}
                            </span>
                            <span class="pago-dark-card__time">{{ formatearHora(pago.created_at) }}</span>
                        </div>
                        <div class="pago-dark-card__sender">{{ pago.remitente }}</div>
                        <div class="mt-2 pt-1.5 border-t border-stone-800 flex justify-end">
                            <button type="button" class="btn-restore" (click)="restaurarAPendiente(pago.id)">
                                <i class="pi pi-undo"></i> Devolver a pendientes
                            </button>
                        </div>
                    </div>

                    <div *ngIf="pagosAsignados.length === 0"
                        class="flex flex-col items-center justify-center text-center py-12 px-3 select-none">
                        <div class="w-11 h-11 rounded-2xl bg-stone-800/90 text-stone-400 flex items-center justify-center mb-2.5">
                            <i class="pi pi-inbox text-lg"></i>
                        </div>
                        <strong class="text-xs font-extrabold text-stone-300 mb-0.5">Sin pagos asignados</strong>
                        <span class="text-[11px] text-stone-500 leading-snug">
                            Al cobrar un pedido con pago vinculado aparecerá aquí
                        </span>
                    </div>
                </ng-container>
            </div>
        </div>
    `,
    styles: [
        `
            :host {
                display: flex;
                flex-direction: column;
                flex: 1;
                min-height: 0;
            }
            .pagos-toast-stack {
                position: fixed;
                left: 18px;
                bottom: 20px;
                z-index: 1120;
                display: flex;
                flex-direction: column;
                gap: 10px;
                width: min(340px, calc(100vw - 36px));
                font-family: 'Plus Jakarta Sans', 'Inter', system-ui, sans-serif;
            }
            .pago-toast {
                background: #181614;
                color: #f8fafc;
                border-radius: 16px;
                padding: 14px 16px;
                border: 1.5px solid #7c3aed;
                box-shadow: 0 20px 44px rgba(2, 6, 23, 0.55);
            }
            .animate-slide-up {
                animation: pagoSlideUp 0.28s ease-out;
            }
            @keyframes pagoSlideUp {
                from {
                    opacity: 0;
                    transform: translateY(14px) scale(0.97);
                }
                to {
                    opacity: 1;
                    transform: translateY(0) scale(1);
                }
            }
            .pago-toast__top,
            .pago-dark-card__top {
                display: flex;
                align-items: center;
                gap: 8px;
                margin-bottom: 8px;
            }
            .pago-toast__badge {
                display: inline-flex;
                align-items: center;
                padding: 2px 9px;
                border-radius: 6px;
                font-size: 11px;
                font-weight: 800;
            }
            .badge--yape {
                background: #7c3aed;
                color: #ffffff;
            }
            .badge--plin {
                background: #0891b2;
                color: #ffffff;
            }
            .badge--interbank {
                background: #059669;
                color: #ffffff;
            }
            .badge--otro {
                background: #475569;
                color: #ffffff;
            }
            .pago-toast__time,
            .pago-dark-card__time {
                margin-left: auto;
                font-size: 11px;
                font-weight: 600;
                color: #a8a29e;
            }
            .pago-toast__close {
                width: 22px;
                height: 22px;
                border-radius: 999px;
                border: 0;
                background: rgba(255, 255, 255, 0.1);
                color: #cbd5e1;
                cursor: pointer;
                display: flex;
                align-items: center;
                justify-content: center;
                font-size: 10px;
            }
            .pago-toast__amount,
            .pago-dark-card__amount {
                font-size: 26px;
                font-weight: 900;
                line-height: 1.1;
                color: #ffffff;
                font-variant-numeric: tabular-nums;
            }
            .pago-toast__sender,
            .pago-dark-card__sender {
                margin-top: 5px;
                font-size: 12.5px;
                font-weight: 600;
                color: #d6d3d1;
            }
            .pago-toast__code,
            .pago-dark-card__code {
                margin-top: 2px;
                font-size: 12px;
                font-weight: 600;
                color: #a8a29e;
                font-variant-numeric: tabular-nums;
            }
            .pago-toast__match {
                margin-top: 10px;
            }
            .match-info-pill {
                background: #1c282b;
                border: 1px solid #233a40;
                color: #38bdf8;
                border-radius: 8px;
                padding: 7px 10px;
                font-size: 11.5px;
                font-weight: 600;
                line-height: 1.3;
            }
            .match-warn-pill {
                background: #272014;
                border: 1px solid #443419;
                color: #fbbf24;
                border-radius: 8px;
                padding: 7px 10px;
                font-size: 11.5px;
                font-weight: 600;
                line-height: 1.3;
            }
            .pago-dark-card {
                background: #171a21;
                border: 1px solid #262b36;
                border-left: 3px solid #10b981;
                border-radius: 12px;
                padding: 12px 13px;
                transition: border-color 0.15s ease;
            }
            .card-accent--yape {
                border-left-color: #8b5cf6;
            }
            .card-accent--plin {
                border-left-color: #10b981;
            }
            .card-accent--interbank {
                border-left-color: #10b981;
            }
            .pago-dark-card:hover {
                border-color: #374151;
            }
            .pago-dark-card__op {
                font-size: 11px;
                font-weight: 700;
                color: #94a3b8;
                font-variant-numeric: tabular-nums;
            }
            .pago-time-pill {
                margin-left: auto;
                display: inline-flex;
                align-items: center;
                gap: 4px;
                padding: 2px 8px;
                border-radius: 999px;
                background: rgba(239, 68, 68, 0.14);
                border: 1px solid rgba(239, 68, 68, 0.45);
                color: #f87171;
                font-size: 10.5px;
                font-weight: 700;
                font-variant-numeric: tabular-nums;
            }
            .sender-prefix {
                color: #94a3b8;
                font-weight: 600;
                margin-right: 4px;
            }
            .pago-dark-card--assigned {
                border-color: #065f46;
                background: #0f1f1a;
            }
            .assigned-pill {
                margin-left: auto;
                background: #059669;
                color: #ffffff;
                border-radius: 999px;
                padding: 2px 8px;
                font-size: 10px;
                font-weight: 800;
            }
            .btn-restore {
                border: 0;
                background: transparent;
                color: #38bdf8;
                font-size: 11px;
                font-weight: 700;
                cursor: pointer;
                display: inline-flex;
                align-items: center;
                gap: 4px;
                padding: 3px 6px;
                border-radius: 6px;
            }
            .btn-restore:hover {
                background: rgba(56, 189, 248, 0.12);
            }
            .btn-discard {
                border: 1px solid rgba(244, 63, 94, 0.28);
                background: rgba(244, 63, 94, 0.08);
                color: #fda4af;
                font-size: 11px;
                font-weight: 700;
                cursor: pointer;
                display: inline-flex;
                align-items: center;
                gap: 5px;
                padding: 3px 8px;
                border-radius: 7px;
                transition: background 0.15s ease, border-color 0.15s ease;
            }
            .btn-discard:hover:not(:disabled) {
                background: rgba(244, 63, 94, 0.18);
                border-color: rgba(244, 63, 94, 0.5);
                color: #fecdd3;
            }
            .btn-discard:disabled,
            .btn-discard-confirm:disabled,
            .btn-discard-cancel:disabled {
                opacity: 0.5;
                cursor: not-allowed;
            }
            .btn-discard-confirm {
                border: 0;
                background: #e11d48;
                color: #ffffff;
                font-size: 10.5px;
                font-weight: 800;
                cursor: pointer;
                padding: 3px 8px;
                border-radius: 6px;
            }
            .btn-discard-confirm:hover:not(:disabled) {
                background: #be123c;
            }
            .btn-discard-cancel {
                border: 1px solid #334155;
                background: transparent;
                color: #cbd5e1;
                font-size: 10.5px;
                font-weight: 700;
                cursor: pointer;
                padding: 3px 8px;
                border-radius: 6px;
            }
            .btn-discard-cancel:hover:not(:disabled) {
                background: rgba(255, 255, 255, 0.08);
            }
            .pago-dark-card--discarded {
                border-color: #292524;
                border-left-color: #57534e;
                background: #141416;
                opacity: 0.85;
            }
            .discarded-pill {
                margin-left: auto;
                background: rgba(244, 63, 94, 0.15);
                border: 1px solid rgba(244, 63, 94, 0.35);
                color: #fda4af;
                border-radius: 999px;
                padding: 2px 8px;
                font-size: 10px;
                font-weight: 800;
            }
        `
    ]
})
export class NotificacionesPagosComponent implements OnInit, OnDestroy {
    @Input() pedidosAbiertos: PedidoAbiertoResumen[] = [];
    @Input() esAdministrador: boolean | null = null;

    pagosHoy: PagoDigitalNotificacion[] = [];
    alertasActivas: Array<{ pago: PagoDigitalNotificacion; timer?: any }> = [];
    tabActiva: 'pendientes' | 'asignados' = 'pendientes';
    refrescando = false;
    vozActiva = true;
    confirmandoDescartarId: number | null = null;
    descartandoIds = new Set<number>();
    confirmandoDescartarTodos = false;
    descartandoTodos = false;
    mostrarDescartados = false;

    private subs: Subscription[] = [];
    private audioCtx: AudioContext | null = null;

    constructor(
        private pagoDigitalService: PagoDigitalService,
        private authService: AuthService,
        private cd: ChangeDetectorRef
    ) {
        try {
            const vozPref = localStorage.getItem(STORAGE_VOZ_KEY);
            if (vozPref !== null) {
                this.vozActiva = vozPref === 'true';
            }
        } catch {}
    }

    ngOnInit(): void {
        this.pagoDigitalService.iniciarMonitoreo();

        this.subs.push(
            this.pagoDigitalService.pagosHoy$.subscribe((lista) => {
                this.pagosHoy = lista;
                this.cd.detectChanges();
            }),
            this.pagoDigitalService.nuevoPago$.subscribe((pago) => {
                this.mostrarAlertaEnVivo(pago);
            }),
            interval(30000).subscribe(() => {
                this.cd.detectChanges();
            })
        );
    }

    ngOnDestroy(): void {
        this.subs.forEach((s) => s.unsubscribe());
        this.alertasActivas.forEach((a) => a.timer && clearTimeout(a.timer));
        this.pagoDigitalService.detenerMonitoreo();
    }

    get esAdminEfectivo(): boolean {
        if (this.esAdministrador !== null) {
            return this.esAdministrador;
        }
        let user: any = this.authService.getCurrentUser();
        if (!user) {
            try {
                user = JSON.parse(localStorage.getItem('currentUser') || 'null');
            } catch {
                user = null;
            }
        }
        if (!user) return false;
        const rol = String(user.rolNombre || user.rol || user.rolCodigo || '').toLowerCase();
        return Number(user.idperfil) === 1 || !!user.esSuperadmin || !!user.esPropietario || rol.includes('admin');
    }

    get pagosPendientes(): PagoDigitalNotificacion[] {
        return this.pagosHoy.filter((p) => p.estado === 'pendiente');
    }

    get pagosAsignados(): PagoDigitalNotificacion[] {
        return this.pagosHoy.filter((p) => p.estado === 'asignado');
    }

    get pagosDescartados(): PagoDigitalNotificacion[] {
        return this.pagosHoy.filter((p) => p.estado === 'descartado');
    }

    async refrescar(): Promise<void> {
        this.refrescando = true;
        await this.pagoDigitalService.cargarPagosHoy(false);
        this.refrescando = false;
        this.cd.detectChanges();
    }

    toggleVoz(): void {
        this.vozActiva = !this.vozActiva;
        try {
            localStorage.setItem(STORAGE_VOZ_KEY, String(this.vozActiva));
        } catch {}
    }

    mostrarAlertaEnVivo(pago: PagoDigitalNotificacion): void {
        this.cerrarAlerta(pago.id);
        const timer = setTimeout(() => {
            this.cerrarAlerta(pago.id);
        }, 18000);

        this.alertasActivas = [{ pago, timer }, ...this.alertasActivas].slice(0, 3);
        this.reproducirSonidoPago();
        if (this.vozActiva) {
            this.hablarPago(pago);
        }
        this.cd.detectChanges();
    }

    cerrarAlerta(pagoId: number): void {
        const found = this.alertasActivas.find((a) => a.pago.id === pagoId);
        if (found?.timer) clearTimeout(found.timer);
        this.alertasActivas = this.alertasActivas.filter((a) => a.pago.id !== pagoId);
        this.cd.detectChanges();
    }

    obtenerMesasCoincidentes(monto: number): PedidoAbiertoResumen[] {
        return (this.pedidosAbiertos || []).filter((p) => this.esExacto(monto, p.total));
    }

    formatearNombresMesas(matches: PedidoAbiertoResumen[]): string {
        return matches
            .map((m) => (m.mesa === '0' ? `Delivery #${m.idpedido}` : `la Mesa ${m.mesa}`))
            .join(' o ');
    }

    esExacto(a: number, b: number): boolean {
        return Math.abs(Number(a || 0) - Number(b || 0)) < 0.01;
    }

    async restaurarAPendiente(pagoId: number): Promise<void> {
        await this.pagoDigitalService.actualizarEstadoPago(pagoId, 'pendiente');
    }

    estaDescartando(pagoId: number): boolean {
        return this.descartandoIds.has(pagoId);
    }

    solicitarDescartar(pagoId: number): void {
        if (!this.esAdminEfectivo) return;
        this.confirmandoDescartarId = pagoId;
    }

    cancelarDescartar(): void {
        this.confirmandoDescartarId = null;
    }

    async confirmarDescartar(pagoId: number): Promise<void> {
        if (!this.esAdminEfectivo || this.descartandoIds.has(pagoId)) return;
        this.descartandoIds.add(pagoId);
        try {
            const res = await this.pagoDigitalService.actualizarEstadoPago(pagoId, 'descartado');
            if (res.success) {
                this.cerrarAlerta(pagoId);
                if (this.confirmandoDescartarId === pagoId) {
                    this.confirmandoDescartarId = null;
                }
            }
        } finally {
            this.descartandoIds.delete(pagoId);
            this.cd.detectChanges();
        }
    }

    async descartarTodosPendientes(): Promise<void> {
        if (!this.esAdminEfectivo || this.descartandoTodos) return;
        const ids = this.pagosPendientes.map((p) => p.id);
        if (ids.length === 0) {
            this.confirmandoDescartarTodos = false;
            return;
        }
        this.descartandoTodos = true;
        try {
            const res = await this.pagoDigitalService.actualizarEstadoPagos(ids, 'descartado');
            if (res.success) {
                ids.forEach((id) => this.cerrarAlerta(id));
                this.confirmandoDescartarTodos = false;
                this.confirmandoDescartarId = null;
            }
        } finally {
            this.descartandoTodos = false;
            this.cd.detectChanges();
        }
    }

    getEtiquetaOrigen(pago: PagoDigitalNotificacion): string {
        if (pago.origen && pago.origen.trim()) return pago.origen;
        const map: Record<MetodoPagoDigital, string> = {
            yape: 'Yape',
            plin: 'Plin',
            interbank: 'Interbank',
            otro: 'Pago Digital'
        };
        return map[pago.metodo] || 'Pago Digital';
    }

    getTiempoRelativo(iso?: string): string {
        if (!iso) return 'Ahora';
        const diffMin = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
        if (diffMin === 0) return 'Ahora';
        if (diffMin === 1) return 'Hace 1 min';
        if (diffMin < 60) return `Hace ${diffMin} min`;
        return this.formatearHora(iso);
    }

    formatearHora(iso?: string): string {
        if (!iso) return '';
        try {
            return new Date(iso).toLocaleTimeString('es-PE', {
                timeZone: 'America/Lima',
                hour: '2-digit',
                minute: '2-digit',
                hour12: false
            });
        } catch {
            return '';
        }
    }

    private reproducirSonidoPago(): void {
        try {
            const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
            if (!AudioContextClass) return;
            if (!this.audioCtx) this.audioCtx = new AudioContextClass();
            if (this.audioCtx.state === 'suspended') this.audioCtx.resume();

            const ctx = this.audioCtx;
            const now = ctx.currentTime;
            [880, 1318.51].forEach((freq, idx) => {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = 'triangle';
                osc.frequency.setValueAtTime(freq, now + idx * 0.11);
                gain.gain.setValueAtTime(0.24, now + idx * 0.11);
                gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.11 + 0.55);
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start(now + idx * 0.11);
                osc.stop(now + idx * 0.11 + 0.6);
            });
        } catch {}
    }

    private hablarPago(pago: PagoDigitalNotificacion): void {
        try {
            if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
            window.speechSynthesis.cancel();
            const montoTexto = Number.isInteger(pago.monto)
                ? `${pago.monto} soles`
                : `${pago.monto.toFixed(2).replace('.', ' con ')} soles`;
            const remitente = pago.remitente && pago.remitente !== 'Cliente' ? ` de ${pago.remitente}` : '';
            const utter = new SpeechSynthesisUtterance(`Pago recibido${remitente}, ${montoTexto}`);
            utter.lang = 'es-PE';
            utter.rate = 1.05;
            window.speechSynthesis.speak(utter);
        } catch {}
    }
}
