import { ChangeDetectorRef, Component, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { Subscription, interval } from 'rxjs';
import { delay, filter, take } from 'rxjs/operators';
import {
    PrioridadTarea,
    Tarea,
    TareaService,
    diferenciaDias,
    estaPospuesta,
    fechaHoyLima,
    horaAhoraLima,
    situacionTarea
} from '../../pages/service/tarea.service';
import { hablarTarea, notificarNavegador, reproducirSonidoTarea, vozTareasActiva } from '../../pages/service/tarea-aviso.util';

interface AlertaTarea {
    tarea: Tarea;
    prueba: boolean;
}

/** Cada cuánto se vuelve a avisar de una tarea que sigue pendiente (según su prioridad). */
const REAVISO_MS: Record<PrioridadTarea, number> = {
    alta: 15 * 60000,
    media: 30 * 60000,
    baja: 60 * 60000
};

const STORAGE_AVISOS_KEY = 'tareas_ultimo_aviso';

@Component({
    selector: 'app-alerta-tareas',
    standalone: true,
    imports: [CommonModule],
    template: `
        <div class="at-stack" *ngIf="resumen.length > 0 || alertas.length > 0" aria-live="polite">
            <!-- Resumen del día (una vez por sesión) -->
            <section *ngIf="resumen.length > 0" class="at-card at-card--resumen" role="status">
                <header class="at-card__head">
                    <div class="at-card__icon at-card__icon--resumen"><i class="pi pi-list"></i></div>
                    <div class="at-card__heading">
                        <strong>Tienes {{ resumen.length }} {{ resumen.length === 1 ? 'tarea pendiente' : 'tareas pendientes' }}</strong>
                        <span>
                            <ng-container *ngIf="resumenVencidas > 0">{{ resumenVencidas }} vencida(s)</ng-container>
                            <ng-container *ngIf="resumenVencidas > 0 && resumenHoy > 0"> · </ng-container>
                            <ng-container *ngIf="resumenHoy > 0">{{ resumenHoy }} para hoy</ng-container>
                        </span>
                    </div>
                    <button type="button" class="at-close" (click)="cerrarResumen()" aria-label="Cerrar resumen"><i class="pi pi-times"></i></button>
                </header>

                <ul class="at-list">
                    <li *ngFor="let t of resumen.slice(0, 5)">
                        <button type="button" class="at-check" (click)="completarDesdeResumen(t)" [attr.aria-label]="'Marcar como hecha: ' + t.titulo" title="Marcar como hecha">
                            <i class="pi pi-check"></i>
                        </button>
                        <div class="at-list__text">
                            <span class="at-list__title">{{ t.titulo }}</span>
                            <span class="at-list__when" [class.is-late]="esVencida(t)">{{ etiqueta(t) }}</span>
                        </div>
                    </li>
                </ul>
                <p *ngIf="resumen.length > 5" class="at-more">y {{ resumen.length - 5 }} más…</p>

                <footer class="at-card__foot">
                    <button type="button" class="at-btn at-btn--primary" (click)="verTareas()">Ver todas</button>
                    <button type="button" class="at-btn" (click)="cerrarResumen()">Después</button>
                </footer>
            </section>

            <!-- Recordatorios por hora -->
            <section *ngFor="let a of alertas" class="at-card at-card--aviso" role="alert">
                <header class="at-card__head">
                    <div class="at-card__icon"><i class="pi pi-bell"></i></div>
                    <div class="at-card__heading">
                        <strong>{{ a.prueba ? 'Prueba de recordatorio' : 'Recordatorio' }}</strong>
                        <span>{{ a.tarea.hora_limite ? 'Para las ' + a.tarea.hora_limite : 'Para hoy' }}</span>
                    </div>
                    <button type="button" class="at-close" (click)="cerrarAlerta(a)" aria-label="Cerrar aviso"><i class="pi pi-times"></i></button>
                </header>

                <p class="at-title">{{ a.tarea.titulo }}</p>
                <p *ngIf="a.tarea.descripcion" class="at-desc">{{ a.tarea.descripcion }}</p>

                <footer class="at-card__foot" *ngIf="!a.prueba">
                    <button type="button" class="at-btn at-btn--ok" (click)="hecha(a)"><i class="pi pi-check"></i> Hecha</button>
                    <button type="button" class="at-btn" (click)="posponer(a, 1)">En 1 hora</button>
                    <button type="button" class="at-btn" (click)="manana(a)">Mañana</button>
                </footer>
                <footer class="at-card__foot" *ngIf="a.prueba">
                    <button type="button" class="at-btn at-btn--primary" (click)="cerrarAlerta(a)">Entendido</button>
                </footer>
            </section>
        </div>
    `,
    styles: [
        `
            .at-stack {
                position: fixed;
                top: 78px;
                right: 16px;
                z-index: 1130;
                display: flex;
                flex-direction: column;
                gap: 10px;
                width: min(380px, calc(100vw - 32px));
                max-height: calc(100vh - 96px);
                overflow-y: auto;
                font-family: 'Plus Jakarta Sans', 'Inter', system-ui, sans-serif;
            }
            .at-card {
                background: #ffffff;
                border: 1px solid #e2e8f0;
                border-radius: 16px;
                padding: 14px 16px;
                box-shadow: 0 18px 40px rgba(15, 23, 42, 0.22);
                animation: atIn 0.25s ease-out;
            }
            .at-card--aviso {
                border-left: 5px solid #f59e0b;
            }
            .at-card--resumen {
                border-left: 5px solid #0f766e;
            }
            @keyframes atIn {
                from {
                    opacity: 0;
                    transform: translateX(16px);
                }
                to {
                    opacity: 1;
                    transform: translateX(0);
                }
            }
            .at-card__head {
                display: flex;
                align-items: center;
                gap: 10px;
            }
            .at-card__icon {
                width: 36px;
                height: 36px;
                flex-shrink: 0;
                border-radius: 10px;
                background: #fef3c7;
                color: #b45309;
                display: flex;
                align-items: center;
                justify-content: center;
            }
            .at-card__icon--resumen {
                background: #ccfbf1;
                color: #0f766e;
            }
            .at-card__heading {
                flex: 1;
                min-width: 0;
                display: flex;
                flex-direction: column;
                line-height: 1.25;
            }
            .at-card__heading strong {
                font-size: 14px;
                color: #0f172a;
            }
            .at-card__heading span {
                font-size: 12px;
                font-weight: 600;
                color: #64748b;
            }
            .at-close {
                width: 28px;
                height: 28px;
                border: 0;
                border-radius: 8px;
                background: transparent;
                color: #64748b;
                cursor: pointer;
                display: flex;
                align-items: center;
                justify-content: center;
            }
            .at-close:hover {
                background: #f1f5f9;
                color: #0f172a;
            }
            .at-title {
                margin: 10px 0 0;
                font-size: 17px;
                font-weight: 800;
                line-height: 1.3;
                color: #0f172a;
                word-break: break-word;
            }
            .at-desc {
                margin: 4px 0 0;
                font-size: 13px;
                color: #64748b;
                line-height: 1.4;
            }
            .at-list {
                list-style: none;
                margin: 10px 0 0;
                padding: 0;
                display: grid;
                gap: 6px;
            }
            .at-list li {
                display: flex;
                align-items: center;
                gap: 10px;
                padding: 6px 8px;
                border-radius: 10px;
                background: #f8fafc;
            }
            .at-list__text {
                min-width: 0;
                display: flex;
                flex-direction: column;
                line-height: 1.25;
            }
            .at-list__title {
                font-size: 13.5px;
                font-weight: 700;
                color: #0f172a;
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
            }
            .at-list__when {
                font-size: 11.5px;
                font-weight: 600;
                color: #64748b;
            }
            .at-list__when.is-late {
                color: #be123c;
            }
            .at-check {
                width: 28px;
                height: 28px;
                flex-shrink: 0;
                border-radius: 999px;
                border: 2px solid #cbd5e1;
                background: #fff;
                color: transparent;
                cursor: pointer;
                display: flex;
                align-items: center;
                justify-content: center;
                font-size: 11px;
            }
            .at-check:hover {
                border-color: #16a34a;
                color: #16a34a;
            }
            .at-more {
                margin: 6px 2px 0;
                font-size: 12px;
                font-weight: 600;
                color: #64748b;
            }
            .at-card__foot {
                display: flex;
                flex-wrap: wrap;
                gap: 6px;
                margin-top: 12px;
            }
            .at-btn {
                min-height: 34px;
                padding: 4px 12px;
                border-radius: 9px;
                border: 1px solid #cbd5e1;
                background: #ffffff;
                color: #334155;
                font-size: 12.5px;
                font-weight: 700;
                cursor: pointer;
                display: inline-flex;
                align-items: center;
                gap: 6px;
            }
            .at-btn:hover {
                background: #f8fafc;
            }
            .at-btn--primary {
                background: #0f766e;
                border-color: #0f766e;
                color: #fff;
            }
            .at-btn--primary:hover {
                background: #115e59;
            }
            .at-btn--ok {
                background: #16a34a;
                border-color: #16a34a;
                color: #fff;
            }
            .at-btn--ok:hover {
                background: #15803d;
            }
            button:focus-visible {
                outline: 2px solid #0f766e;
                outline-offset: 2px;
            }
            @media (prefers-reduced-motion: reduce) {
                .at-card {
                    animation: none;
                }
            }
        `
    ]
})
export class AlertaTareasComponent implements OnInit, OnDestroy {
    resumen: Tarea[] = [];
    alertas: AlertaTarea[] = [];

    private resumenIds: number[] = [];
    private subs: Subscription[] = [];
    private activo = false;
    private inicializado = false;
    private monitoreoIniciado = false;

    constructor(
        private tareaService: TareaService,
        private router: Router,
        private cd: ChangeDetectorRef
    ) {}

    get resumenVencidas(): number {
        return this.resumen.filter((t) => this.esVencida(t)).length;
    }

    get resumenHoy(): number {
        return this.resumen.length - this.resumenVencidas;
    }

    ngOnInit(): void {
        if (!this.tareaService.tieneAcceso()) return;
        this.activo = true;
        this.monitoreoIniciado = true;
        this.tareaService.iniciarMonitoreo();

        this.subs.push(
            this.tareaService.alertaManual$.subscribe((t) => this.mostrarAlerta(t, true)),
            // Revisa cada 10 s si llegó la hora exacta de alguna tarea
            interval(10000).subscribe(() => this.evaluar()),
            // Cualquier cambio (completar, posponer, editar, crear) refresca visibles y evalúa pendientes inmediatos
            this.tareaService.tareas$.subscribe(() => {
                if (this.resumen.length > 0 || this.alertas.length > 0) this.refrescarVisibles();
                if (this.inicializado) this.evaluar();
            }),
            // Al entrar: espera a que carguen las tareas y muestra el resumen del día
            this.tareaService.cargado$
                .pipe(
                    filter(Boolean),
                    take(1),
                    delay(2000)
                )
                .subscribe(() => {
                    this.inicializado = true;
                    this.mostrarResumenInicial();
                    this.evaluar();
                })
        );
    }

    ngOnDestroy(): void {
        this.activo = false;
        this.subs.forEach((s) => s.unsubscribe());
        if (this.monitoreoIniciado) {
            this.monitoreoIniciado = false;
            this.tareaService.detenerMonitoreo();
        }
    }

    // ─────────────────────────────────────────────────────────────
    // Resumen inicial
    // ─────────────────────────────────────────────────────────────

    private mostrarResumenInicial(): void {
        if (!this.activo) return;
        const hoy = fechaHoyLima();
        const clave = `tareas_resumen_${hoy}`;
        try {
            if (sessionStorage.getItem(clave)) return;
        } catch {}

        const ahora = horaAhoraLima();
        const pendientes = this.tareaService.snapshot.filter((t) => {
            if (t.estado !== 'pendiente') return false;
            const s = situacionTarea(t, hoy, ahora);
            return s === 'vencida' || s === 'hoy';
        });
        if (pendientes.length === 0) return;

        try {
            sessionStorage.setItem(clave, '1');
        } catch {}

        this.resumenIds = pendientes.map((t) => t.idtarea);
        this.resumen = this.ordenarResumen(pendientes);
        reproducirSonidoTarea();
        if (vozTareasActiva()) {
            hablarTarea(`Tienes ${pendientes.length} ${pendientes.length === 1 ? 'tarea pendiente' : 'tareas pendientes'}`);
        }
        this.cd.detectChanges();
    }

    private ordenarResumen(lista: Tarea[]): Tarea[] {
        return [...lista].sort((a, b) => {
            const va = this.esVencida(a) ? 0 : 1;
            const vb = this.esVencida(b) ? 0 : 1;
            if (va !== vb) return va - vb;
            return `${a.fecha_limite}${a.hora_limite || '99:99'}`.localeCompare(`${b.fecha_limite}${b.hora_limite || '99:99'}`);
        });
    }

    esVencida(t: Tarea): boolean {
        return situacionTarea(t) === 'vencida';
    }

    etiqueta(t: Tarea): string {
        if (!t.fecha_limite) return '';
        const dias = diferenciaDias(t.fecha_limite, fechaHoyLima());
        const hora = t.hora_limite ? ` ${t.hora_limite}` : '';
        if (dias === 0) return `Hoy${hora}`;
        if (dias === -1) return `Venció ayer${hora}`;
        if (dias < 0) return `Venció hace ${-dias} días`;
        return `En ${dias} días${hora}`;
    }

    cerrarResumen(): void {
        this.resumen = [];
        this.resumenIds = [];
    }

    async completarDesdeResumen(t: Tarea): Promise<void> {
        await this.tareaService.completar(t);
    }

    verTareas(): void {
        this.cerrarResumen();
        this.router.navigate(['/tareas']);
    }

    // ─────────────────────────────────────────────────────────────
    // Recordatorios por hora
    // ─────────────────────────────────────────────────────────────

    private leerAvisos(): Record<string, number> {
        try {
            const raw = JSON.parse(localStorage.getItem(STORAGE_AVISOS_KEY) || '{}');
            return raw && typeof raw === 'object' ? raw : {};
        } catch {
            return {};
        }
    }

    private guardarAvisos(mapa: Record<string, number>): void {
        const limite = Date.now() - 2 * 86400000;
        const limpio: Record<string, number> = {};
        Object.keys(mapa).forEach((k) => {
            if (mapa[k] >= limite) limpio[k] = mapa[k];
        });
        try {
            localStorage.setItem(STORAGE_AVISOS_KEY, JSON.stringify(limpio));
        } catch {}
    }

    private claveAviso(t: Tarea): string {
        return `${t.idtarea}|${t.fecha_limite}|${t.hora_limite}`;
    }

    private evaluar(): void {
        if (!this.activo) return;
        this.refrescarVisibles(false);

        const lista = this.tareaService.snapshot;
        const mapa = this.leerAvisos();
        const ahoraMs = Date.now();
        let cambio = false;

        for (const t of this.tareaService.tareasParaAlertar(lista)) {
            if (this.alertas.some((a) => a.tarea.idtarea === t.idtarea)) continue;
            const clave = this.claveAviso(t);
            const ultimo = mapa[clave] || 0;
            if (ultimo && ahoraMs - ultimo < REAVISO_MS[t.prioridad]) continue;
            mapa[clave] = ahoraMs;
            cambio = true;
            this.mostrarAlerta(t, false);
        }

        if (cambio) this.guardarAvisos(mapa);
        this.cd.detectChanges();
    }

    /** Quita lo que ya no corresponde (hecha, eliminada, pospuesta) y actualiza los datos visibles. */
    private refrescarVisibles(detectar: boolean = true): void {
        if (!this.activo) return;
        const lista = this.tareaService.snapshot;
        const hoy = fechaHoyLima();
        const ahora = horaAhoraLima();

        if (this.alertas.length > 0) {
            this.alertas = this.alertas.flatMap((a) => {
                if (a.prueba) return [a];
                const fresca = lista.find((t) => t.idtarea === a.tarea.idtarea);
                return fresca && fresca.estado === 'pendiente' && !estaPospuesta(fresca) ? [{ ...a, tarea: fresca }] : [];
            });
        }

        if (this.resumenIds.length > 0) {
            const vigentes = lista.filter((t) => {
                if (!this.resumenIds.includes(t.idtarea) || t.estado !== 'pendiente') return false;
                const s = situacionTarea(t, hoy, ahora);
                return s === 'vencida' || s === 'hoy';
            });
            this.resumen = this.ordenarResumen(vigentes);
            if (vigentes.length === 0) this.resumenIds = [];
        }

        if (detectar) this.cd.detectChanges();
    }

    private mostrarAlerta(tarea: Tarea, prueba: boolean): void {
        if (!this.activo) return;
        this.alertas = [{ tarea, prueba }, ...this.alertas.filter((a) => a.tarea.idtarea !== tarea.idtarea)].slice(0, 3);
        reproducirSonidoTarea();
        if (vozTareasActiva()) {
            hablarTarea(`Recordatorio: ${tarea.titulo}`);
        }
        if (!prueba && typeof document !== 'undefined' && document.visibilityState === 'hidden') {
            notificarNavegador('Recordatorio', tarea.titulo, `tarea-${tarea.idtarea}`);
        }
        // Enviar también al celular al momento exacto (WhatsApp / Correo) si aún no se envió
        if (
            !prueba &&
            ((tarea.notificar_whatsapp !== false && !tarea.ultimo_envio_whatsapp) ||
                (tarea.notificar_email !== false && !tarea.ultimo_envio_email))
        ) {
            this.tareaService
                .enviarTareaAlCelular(tarea.idtarea, false, 'ambos')
                .then((res) => {
                    if (res && !res.ok && (res.whatsapp?.error || res.email?.error || res.error)) {
                        console.warn('[AlertaTareas] No se pudo enviar al celular:', res.whatsapp?.error || res.email?.error || res.error);
                    }
                })
                .catch((err) => {
                    console.warn('[AlertaTareas] Error llamando a enviarTareaAlCelular:', err);
                });
        }
        this.cd.detectChanges();
    }

    cerrarAlerta(a: AlertaTarea): void {
        this.alertas = this.alertas.filter((x) => x !== a);
    }

    async hecha(a: AlertaTarea): Promise<void> {
        this.cerrarAlerta(a);
        await this.tareaService.completar(a.tarea);
    }

    async posponer(a: AlertaTarea, horas: number): Promise<void> {
        this.cerrarAlerta(a);
        // Para que vuelva a avisar apenas termine el tiempo de espera
        const mapa = this.leerAvisos();
        delete mapa[this.claveAviso(a.tarea)];
        this.guardarAvisos(mapa);
        await this.tareaService.posponerHoras(a.tarea.idtarea, horas);
    }

    async manana(a: AlertaTarea): Promise<void> {
        this.cerrarAlerta(a);
        await this.tareaService.moverAManana(a.tarea.idtarea);
    }
}
