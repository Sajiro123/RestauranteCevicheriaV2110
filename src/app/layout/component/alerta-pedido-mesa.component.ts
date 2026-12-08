import { CommonModule } from '@angular/common';
import { ChangeDetectorRef, Component, OnDestroy, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Subscription, interval } from 'rxjs';
import { SolicitudPedidoMesa } from '../../model/CartaCliente';
import { CartaClienteService } from '../../pages/service/carta-cliente.service';
import { PedidoService } from '../../pages/service/pedido.service';
import { AuthService } from '../../services/auth.service';

@Component({
    selector: 'app-alerta-pedido-mesa',
    standalone: true,
    imports: [CommonModule, FormsModule],
    template: `
        <!-- Botón flotante si hay solicitudes pendientes y el modal está minimizado -->
        <button *ngIf="!visible && pendientes.length > 0"
            type="button"
            class="qr-waiter-fab"
            (click)="abrirSiguientePendiente()"
            title="Ver solicitudes de mesa por aprobar">
            <span class="qr-waiter-fab__pulse"></span>
            <i class="pi pi-bell"></i>
            <span>{{ pendientes.length }} {{ pendientes.length === 1 ? 'pedido QR en mesa' : 'pedidos QR en mesas' }}</span>
        </button>

        <!-- Modal de aprobación para el mesero -->
        <div *ngIf="visible && solicitudActiva" class="qr-alert-backdrop">
            <div class="qr-alert-card">
                <div class="qr-alert-header">
                    <div class="qr-alert-header__left">
                        <div class="qr-alert-icon">
                            <i [class]="esSolicitudDelivery(solicitudActiva) ? 'fa-solid fa-motorcycle' : 'pi pi-qrcode'"></i>
                        </div>
                        <div>
                            <span class="qr-alert-eyebrow">{{ esSolicitudDelivery(solicitudActiva) ? 'NUEVO PEDIDO DELIVERY WEB' : 'NUEVO PEDIDO DESDE CARTA QR' }}</span>
                            <h3 class="qr-alert-title" *ngIf="!esSolicitudDelivery(solicitudActiva); else tituloDeliveryAlert">
                                Mesa {{ solicitudActiva.numero_mesa }}
                                <span *ngIf="solicitudActiva.piso" class="qr-alert-piso">· Piso {{ solicitudActiva.piso }}</span>
                            </h3>
                            <ng-template #tituloDeliveryAlert>
                                <h3 class="qr-alert-title">
                                    Delivery · {{ solicitudActiva.nombre_cliente || 'Cliente Web' }}
                                </h3>
                            </ng-template>
                        </div>
                    </div>

                    <div class="qr-alert-header__right">
                        <span *ngIf="pendientes.length > 1" class="qr-alert-queue">
                            +{{ pendientes.length - 1 }} en cola
                        </span>
                        <button type="button" class="qr-alert-icon-btn" (click)="silenciar()" [title]="sonando ? 'Silenciar sonido' : 'Silenciado'">
                            <i [class]="sonando ? 'pi pi-volume-up' : 'pi pi-volume-off'"></i>
                        </button>
                        <button type="button" class="qr-alert-icon-btn" (click)="minimizar()" title="Minimizar">
                            <i class="pi pi-minus"></i>
                        </button>
                    </div>
                </div>

                <div class="qr-alert-meta">
                    <span *ngIf="solicitudActiva.nombre_cliente">
                        <i class="pi pi-user"></i> {{ solicitudActiva.nombre_cliente }}
                    </span>
                    <span>
                        <i class="pi pi-clock"></i> {{ getTiempoTranscurrido(solicitudActiva.created_at) }}
                    </span>
                    <span class="qr-alert-total">Total: S/ {{ solicitudActiva.total | number:'1.2-2' }}</span>
                </div>

                <div class="qr-alert-body">
                    <div class="qr-alert-items">
                        <div *ngFor="let it of solicitudActiva.items" class="qr-alert-item">
                            <span class="qr-alert-qty">{{ it.cantidad }}×</span>
                            <div class="qr-alert-item__info">
                                <strong>{{ it.nombre }}</strong>
                                <div class="qr-alert-item__tags">
                                    <span *ngIf="it.para_llevar" class="tag-llevar">Para llevar</span>
                                    <span *ngFor="let t of it.toppings" class="tag-top">{{ t.nombre }}</span>
                                    <span *ngIf="it.nota" class="tag-nota">“{{ it.nota }}”</span>
                                </div>
                            </div>
                            <span class="qr-alert-price">S/ {{ it.subtotal | number:'1.2-2' }}</span>
                        </div>
                    </div>

                    <div *ngIf="solicitudActiva.comentario" class="qr-alert-comment">
                        <i class="pi pi-comment"></i>
                        <span><b>Nota del cliente:</b> {{ solicitudActiva.comentario }}</span>
                    </div>

                    <!-- Selección rápida de mozo responsable -->
                    <div class="qr-alert-mozo" *ngIf="mozos.length > 0 && !modoRechazo">
                        <label for="qr-mozo-sel">Mesero asignado:</label>
                        <select id="qr-mozo-sel" [(ngModel)]="mozoSeleccionadoId" class="qr-alert-select">
                            <option *ngFor="let m of mozos" [ngValue]="m.idpersona">{{ m.nombres }}</option>
                        </select>
                    </div>

                    <!-- Panel de motivo de rechazo -->
                    <div *ngIf="modoRechazo" class="qr-reject-box">
                        <label>Motivo del rechazo (lo verá el cliente en su celular):</label>
                        <div class="qr-reject-chips">
                            <button type="button" (click)="motivoRechazo = 'Uno de los platos se agotó hoy'">Plato agotado</button>
                            <button type="button" (click)="motivoRechazo = 'Pedido duplicado'">Duplicado</button>
                            <button type="button" (click)="motivoRechazo = 'Verificando mesa con el mesero'">Verificar mesa</button>
                        </div>
                        <input type="text" [(ngModel)]="motivoRechazo" placeholder="Escribe un motivo breve..." class="qr-reject-input" />
                    </div>

                    <div *ngIf="errorAccion" class="qr-alert-error">
                        <i class="pi pi-exclamation-triangle"></i>
                        <span>{{ errorAccion }}</span>
                    </div>
                </div>

                <div class="qr-alert-footer">
                    <ng-container *ngIf="!modoRechazo; else botonesRechazo">
                        <button type="button" class="qr-btn qr-btn--reject" [disabled]="procesando" (click)="modoRechazo = true">
                            <i class="pi pi-times"></i> Rechazar
                        </button>
                        <button type="button" class="qr-btn qr-btn--accept" [disabled]="procesando" (click)="aceptar(false)">
                            <i [class]="procesando ? 'pi pi-spin pi-spinner' : 'pi pi-check'"></i>
                            <span>{{ procesando ? 'Registrando...' : 'Aceptar y Registrar' }}</span>
                        </button>
                        <button type="button" class="qr-btn qr-btn--print" [disabled]="procesando" (click)="aceptar(true)" title="Aceptar, registrar y mandar comanda a cocina">
                            <i class="pi pi-print"></i>
                            <span>Aceptar + Cocina</span>
                        </button>
                    </ng-container>

                    <ng-template #botonesRechazo>
                        <button type="button" class="qr-btn qr-btn--ghost" [disabled]="procesando" (click)="modoRechazo = false">
                            Volver
                        </button>
                        <button type="button" class="qr-btn qr-btn--reject-solid" [disabled]="procesando" (click)="confirmarRechazo()">
                            <i [class]="procesando ? 'pi pi-spin pi-spinner' : 'pi pi-ban'"></i>
                            <span>Confirmar rechazo</span>
                        </button>
                    </ng-template>
                </div>
            </div>
        </div>
    `,
    styles: [
        `
            .qr-waiter-fab {
                position: fixed;
                right: 18px;
                bottom: 20px;
                z-index: 1090;
                border: 0;
                border-radius: 999px;
                background: #0369a1;
                color: #ffffff;
                padding: 12px 18px;
                font-size: 13px;
                font-weight: 800;
                display: inline-flex;
                align-items: center;
                gap: 8px;
                cursor: pointer;
                box-shadow: 0 12px 28px rgba(3, 105, 161, 0.42);
            }
            .qr-waiter-fab__pulse {
                width: 10px;
                height: 10px;
                border-radius: 50%;
                background: #38bdf8;
                animation: qrPulse 1.2s infinite;
            }
            @keyframes qrPulse {
                0%, 100% { transform: scale(1); opacity: 1; }
                50% { transform: scale(1.6); opacity: 0.4; }
            }
            .qr-alert-backdrop {
                position: fixed;
                inset: 0;
                z-index: 1150;
                background: rgba(15, 23, 42, 0.65);
                backdrop-filter: blur(4px);
                display: flex;
                align-items: center;
                justify-content: center;
                padding: 16px;
            }
            .qr-alert-card {
                width: 100%;
                max-width: 520px;
                background: #ffffff;
                border-radius: 22px;
                overflow: hidden;
                box-shadow: 0 28px 64px rgba(15, 23, 42, 0.35);
                border: 2px solid #0284c7;
                font-family: 'Plus Jakarta Sans', 'Inter', system-ui, sans-serif;
            }
            .qr-alert-header {
                background: linear-gradient(135deg, #0c4a6e 0%, #0369a1 100%);
                color: #ffffff;
                padding: 16px 18px;
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 10px;
            }
            .qr-alert-header__left {
                display: flex;
                align-items: center;
                gap: 12px;
            }
            .qr-alert-icon {
                width: 44px;
                height: 44px;
                border-radius: 14px;
                background: rgba(255, 255, 255, 0.16);
                display: flex;
                align-items: center;
                justify-content: center;
                font-size: 20px;
            }
            .qr-alert-eyebrow {
                display: block;
                font-size: 10px;
                font-weight: 800;
                letter-spacing: 0.14em;
                color: #bae6fd;
            }
            .qr-alert-title {
                margin: 2px 0 0;
                font-size: 22px;
                font-weight: 800;
                color: #ffffff;
                line-height: 1.1;
            }
            .qr-alert-piso {
                font-size: 14px;
                font-weight: 600;
                color: #e0f2fe;
            }
            .qr-alert-header__right {
                display: flex;
                align-items: center;
                gap: 6px;
            }
            .qr-alert-queue {
                background: #f59e0b;
                color: #0f172a;
                padding: 4px 9px;
                border-radius: 999px;
                font-size: 11px;
                font-weight: 800;
            }
            .qr-alert-icon-btn {
                width: 32px;
                height: 32px;
                border-radius: 999px;
                border: 1px solid rgba(255, 255, 255, 0.25);
                background: rgba(255, 255, 255, 0.12);
                color: #ffffff;
                cursor: pointer;
                display: flex;
                align-items: center;
                justify-content: center;
            }
            .qr-alert-meta {
                background: #f0f9ff;
                border-bottom: 1px solid #bae6fd;
                padding: 10px 18px;
                display: flex;
                flex-wrap: wrap;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
                font-size: 12.5px;
                font-weight: 700;
                color: #0c4a6e;
            }
            .qr-alert-total {
                font-size: 15px;
                font-weight: 800;
                color: #0369a1;
            }
            .qr-alert-body {
                padding: 16px 18px;
                max-height: 55vh;
                overflow-y: auto;
            }
            .qr-alert-items {
                display: flex;
                flex-direction: column;
                gap: 8px;
            }
            .qr-alert-item {
                display: flex;
                align-items: flex-start;
                gap: 10px;
                padding: 10px 12px;
                border-radius: 12px;
                background: #f8fafc;
                border: 1px solid #e2e8f0;
            }
            .qr-alert-qty {
                background: #0369a1;
                color: #ffffff;
                border-radius: 8px;
                padding: 3px 8px;
                font-size: 13px;
                font-weight: 800;
                flex-shrink: 0;
            }
            .qr-alert-item__info {
                flex: 1;
                min-width: 0;
                strong { font-size: 14px; color: #0f172a; display: block; }
            }
            .qr-alert-item__tags {
                display: flex;
                flex-wrap: wrap;
                gap: 4px;
                margin-top: 4px;
            }
            .tag-llevar {
                background: #ffedd5;
                color: #c2410c;
                padding: 2px 7px;
                border-radius: 999px;
                font-size: 10.5px;
                font-weight: 700;
            }
            .tag-top {
                background: #e0f2fe;
                color: #0369a1;
                padding: 2px 7px;
                border-radius: 999px;
                font-size: 10.5px;
                font-weight: 700;
            }
            .tag-nota {
                font-size: 11.5px;
                color: #475569;
                font-style: italic;
            }
            .qr-alert-price {
                font-size: 13.5px;
                font-weight: 800;
                color: #0f172a;
                white-space: nowrap;
            }
            .qr-alert-comment {
                margin-top: 12px;
                padding: 10px 12px;
                border-radius: 12px;
                background: #fffbeb;
                border: 1px solid #fde68a;
                color: #92400e;
                font-size: 12.5px;
                display: flex;
                align-items: center;
                gap: 8px;
            }
            .qr-alert-mozo {
                margin-top: 12px;
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 10px;
                font-size: 12.5px;
                font-weight: 700;
                color: #334155;
            }
            .qr-alert-select {
                flex: 1;
                border: 1.5px solid #cbd5e1;
                border-radius: 10px;
                padding: 7px 10px;
                font-size: 13px;
                font-weight: 700;
                color: #0f172a;
                background: #ffffff;
            }
            .qr-reject-box {
                margin-top: 12px;
                padding: 12px;
                border-radius: 12px;
                background: #fff1f2;
                border: 1px solid #fecdd3;
                label { display: block; font-size: 12px; font-weight: 800; color: #9f1239; margin-bottom: 8px; }
            }
            .qr-reject-chips {
                display: flex;
                flex-wrap: wrap;
                gap: 6px;
                margin-bottom: 8px;
                button {
                    border: 1px solid #fda4af;
                    background: #ffffff;
                    color: #9f1239;
                    border-radius: 999px;
                    padding: 4px 10px;
                    font-size: 11.5px;
                    font-weight: 700;
                    cursor: pointer;
                }
            }
            .qr-reject-input {
                width: 100%;
                border: 1px solid #fda4af;
                border-radius: 10px;
                padding: 8px 10px;
                font-size: 13px;
                background: #ffffff;
                color: #0f172a;
            }
            .qr-alert-error {
                margin-top: 10px;
                padding: 8px 10px;
                border-radius: 10px;
                background: #fee2e2;
                color: #991b1b;
                font-size: 12px;
                font-weight: 700;
                display: flex;
                align-items: center;
                gap: 6px;
            }
            .qr-alert-footer {
                padding: 14px 18px;
                background: #f8fafc;
                border-top: 1px solid #e2e8f0;
                display: flex;
                flex-wrap: wrap;
                gap: 8px;
                justify-content: flex-end;
            }
            .qr-btn {
                border: 0;
                border-radius: 12px;
                padding: 10px 14px;
                font-size: 13px;
                font-weight: 800;
                cursor: pointer;
                display: inline-flex;
                align-items: center;
                gap: 6px;

                &:disabled { opacity: 0.6; cursor: not-allowed; }
                &--reject { background: #fff1f2; color: #be123c; border: 1px solid #fecdd3; }
                &--reject-solid { background: #be123c; color: #ffffff; }
                &--accept { background: #059669; color: #ffffff; flex: 1; justify-content: center; }
                &--print { background: #0369a1; color: #ffffff; }
                &--ghost { background: #ffffff; color: #334155; border: 1px solid #cbd5e1; }
            }
        `
    ]
})
export class AlertaPedidoMesaComponent implements OnInit, OnDestroy {
    pendientes: SolicitudPedidoMesa[] = [];
    solicitudActiva: SolicitudPedidoMesa | null = null;
    visible = false;
    sonando = false;
    procesando = false;
    modoRechazo = false;
    motivoRechazo = '';
    errorAccion: string | null = null;

    mozos: Array<{ idpersona: number; nombres: string }> = [];
    mozoSeleccionadoId: number = 1;

    private realtimeChannel: any = null;
    private pollSub: Subscription | null = null;
    private soundInterval: any = null;
    private audioCtx: AudioContext | null = null;
    private idsVistos = new Set<number>();

    constructor(
        private cartaService: CartaClienteService,
        private pedidoService: PedidoService,
        private authService: AuthService,
        private router: Router,
        private cd: ChangeDetectorRef
    ) {}

    ngOnInit(): void {
        this.cargarMozos();
        this.cargarPendientes(true);

        this.realtimeChannel = this.cartaService.suscribirSolicitudesMesero(() => {
            this.cargarPendientes(false);
        });

        this.pollSub = interval(7000).subscribe(() => {
            if (typeof document === 'undefined' || document.visibilityState === 'visible') {
                this.cargarPendientes(false);
            }
        });
    }

    ngOnDestroy(): void {
        this.silenciar();
        if (this.pollSub) this.pollSub.unsubscribe();
        if (this.realtimeChannel) {
            try {
                this.realtimeChannel.unsubscribe?.();
            } catch {}
        }
    }

    private cargarMozos(): void {
        this.pedidoService.loadMozos().subscribe({
            next: (res: any) => {
                const list = res?.data || res || [];
                if (Array.isArray(list) && list.length > 0) {
                    this.mozos = list;
                    const currentName = (this.authService.getCurrentUser()?.nombre || '').toLowerCase();
                    const match = this.mozos.find((m) => currentName && m.nombres?.toLowerCase().includes(currentName.split(' ')[0]));
                    this.mozoSeleccionadoId = match ? match.idpersona : this.mozos[0].idpersona;
                }
            },
            error: () => {}
        });
    }

    private async cargarPendientes(esInicial: boolean): Promise<void> {
        const lista = await this.cartaService.listarSolicitudesPendientes();
        this.pendientes = lista;

        const nuevas = lista.filter((s) => s.id && !this.idsVistos.has(s.id));
        if (nuevas.length > 0) {
            nuevas.forEach((n) => n.id && this.idsVistos.add(n.id));
            if (!this.visible) {
                this.solicitudActiva = nuevas[0];
                this.modoRechazo = false;
                this.motivoRechazo = '';
                this.errorAccion = null;
                this.visible = true;
                if (!esInicial) {
                    this.iniciarSonido();
                } else {
                    this.reproducirTimbre();
                }
            }
        } else if (this.solicitudActiva?.id && !lista.some((s) => s.id === this.solicitudActiva?.id)) {
            // Otro mesero ya la atendió
            this.silenciar();
            if (lista.length > 0) {
                this.solicitudActiva = lista[0];
            } else {
                this.solicitudActiva = null;
                this.visible = false;
            }
        }

        this.cd.detectChanges();
    }

    esSolicitudDelivery(sol: SolicitudPedidoMesa | null): boolean {
        if (!sol) return false;
        return (
            String(sol.numero_mesa || '').trim() === '0' ||
            String(sol.piso || '').toLowerCase() === 'delivery'
        );
    }

    abrirSiguientePendiente(): void {
        if (this.pendientes.length === 0) return;
        this.solicitudActiva = this.pendientes[0];
        this.modoRechazo = false;
        this.errorAccion = null;
        this.visible = true;
    }

    minimizar(): void {
        this.silenciar();
        this.visible = false;
    }

    async aceptar(imprimirCocina: boolean): Promise<void> {
        if (!this.solicitudActiva || this.procesando) return;
        this.procesando = true;
        this.errorAccion = null;
        this.silenciar();

        try {
            const usuarioActual = this.authService.getCurrentUser();
            const mozoObj = this.mozos.find((m) => Number(m.idpersona) === Number(this.mozoSeleccionadoId));
            const nombreMesero = mozoObj?.nombres || usuarioActual?.nombre || 'Mesero';

            const res = await this.cartaService.aceptarSolicitudYRegistrarPedido(
                this.solicitudActiva,
                Number(this.mozoSeleccionadoId) || 1,
                nombreMesero
            );

            if (!res.success) {
                this.errorAccion = res.error || 'No se pudo registrar el pedido.';
                return;
            }

            const mesaNumero = this.solicitudActiva.numero_mesa;
            const idPedido = res.idpedido;

            this.avanzarCola(this.solicitudActiva.id);

            if (imprimirCocina && idPedido) {
                const pedidoTrigger = { idpedido: idPedido, mesa: mesaNumero };
                if (!this.router.url.includes('/mesas')) {
                    this.router.navigate(['/mesas']).then(() => {
                        setTimeout(() => this.pedidoService.ejecutarSeleccionEImpresion(pedidoTrigger), 450);
                    });
                } else {
                    this.pedidoService.ejecutarSeleccionEImpresion(pedidoTrigger);
                }
            }
        } finally {
            this.procesando = false;
            this.cd.detectChanges();
        }
    }

    async confirmarRechazo(): Promise<void> {
        if (!this.solicitudActiva?.id || this.procesando) return;
        this.procesando = true;
        this.errorAccion = null;
        this.silenciar();

        try {
            const atendidoPor = this.authService.getCurrentUser()?.nombre || 'Mesero';
            const res = await this.cartaService.rechazarSolicitudMesa(
                this.solicitudActiva.id,
                this.motivoRechazo || 'Pedido no disponible en este momento',
                atendidoPor
            );

            if (!res.success) {
                this.errorAccion = res.error || 'No se pudo rechazar la solicitud.';
                return;
            }

            this.avanzarCola(this.solicitudActiva.id);
        } finally {
            this.procesando = false;
            this.cd.detectChanges();
        }
    }

    private avanzarCola(idAtendido?: number): void {
        this.pendientes = this.pendientes.filter((s) => s.id !== idAtendido);
        this.modoRechazo = false;
        this.motivoRechazo = '';
        if (this.pendientes.length > 0) {
            this.solicitudActiva = this.pendientes[0];
            this.visible = true;
        } else {
            this.solicitudActiva = null;
            this.visible = false;
        }
    }

    getTiempoTranscurrido(createdAt?: string): string {
        if (!createdAt) return 'Hace instantes';
        const diff = Math.max(0, Math.floor((Date.now() - new Date(createdAt).getTime()) / 60000));
        if (diff === 0) return 'Hace instantes';
        return `Hace ${diff} min`;
    }

    private iniciarSonido(): void {
        this.silenciar();
        this.sonando = true;
        this.reproducirTimbre();
        this.soundInterval = setInterval(() => {
            if (this.sonando && this.visible) {
                this.reproducirTimbre();
            }
        }, 4500);
    }

    silenciar(): void {
        this.sonando = false;
        if (this.soundInterval) {
            clearInterval(this.soundInterval);
            this.soundInterval = null;
        }
    }

    private reproducirTimbre(): void {
        try {
            const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
            if (!AudioContextClass) return;
            if (!this.audioCtx) this.audioCtx = new AudioContextClass();
            if (this.audioCtx.state === 'suspended') this.audioCtx.resume();

            const ctx = this.audioCtx;
            const now = ctx.currentTime;
            [784, 987.77, 1174.66].forEach((freq, idx) => {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = 'sine';
                osc.frequency.setValueAtTime(freq, now + idx * 0.13);
                gain.gain.setValueAtTime(0.28, now + idx * 0.13);
                gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.13 + 0.8);
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start(now + idx * 0.13);
                osc.stop(now + idx * 0.13 + 0.85);
            });
        } catch {}
    }
}
