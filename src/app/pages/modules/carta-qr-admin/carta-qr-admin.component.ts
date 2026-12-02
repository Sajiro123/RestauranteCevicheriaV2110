import { CommonModule } from '@angular/common';
import { ChangeDetectorRef, Component, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import * as QRCode from 'qrcode';
import { MessageService } from 'primeng/api';
import { ToastModule } from 'primeng/toast';
import { ConfigCartaCliente, MesaQrInfo, SugerenciaBuzon } from '../../../model/CartaCliente';
import { CartaClienteService } from '../../service/carta-cliente.service';

interface MesaQrRender extends MesaQrInfo {
    qrDataUrl: string;
}

@Component({
    selector: 'app-carta-qr-admin',
    standalone: true,
    imports: [CommonModule, FormsModule, ToastModule],
    providers: [MessageService],
    templateUrl: './carta-qr-admin.component.html',
    styleUrls: ['./carta-qr-admin.component.scss']
})
export class CartaQrAdminComponent implements OnInit {
    tabActiva: 'qrs' | 'config' | 'buzon' = 'qrs';
    cargando = true;
    guardandoConfig = false;
    subiendoPortada = false;
    tablaMigracionLista = true;

    baseOrigin = typeof window !== 'undefined' ? window.location.origin : '';
    mesasQr: MesaQrRender[] = [];
    filtroPiso: 'todos' | '1' | '2' = 'todos';

    config: ConfigCartaCliente = {
        id: 1,
        nombre_local: 'El Puerto Cevichero de Willy',
        subtitulo: 'Ceviches frescos y sabor norteño al instante',
        wifi_ssid: '',
        wifi_password: '',
        wifi_tipo: 'WPA',
        google_review_url: '',
        whatsapp_numero: '',
        mensaje_bienvenida: 'Explora nuestra carta, arma tu pedido y tu mesero lo confirmará en segundos.',
        portada_url: '',
        pedidos_qr_activos: true
    };
    wifiQrPreview: string | null = null;

    sugerencias: SugerenciaBuzon[] = [];
    filtroBuzon: 'todos' | 'no_leidos' | 'sugerencia' | 'felicitacion' | 'reclamo' = 'todos';

    constructor(
        private cartaService: CartaClienteService,
        private messageService: MessageService,
        private cd: ChangeDetectorRef
    ) {}

    async ngOnInit(): Promise<void> {
        await this.cargarTodo();
    }

    async cargarTodo(): Promise<void> {
        this.cargando = true;
        try {
            const [configRes, mesas, buzonRes] = await Promise.all([
                this.cartaService.obtenerConfigCarta(true),
                this.cartaService.obtenerMesasConQr(this.baseOrigin),
                this.cartaService.listarSugerencias()
            ]);

            this.config = configRes.config;
            this.tablaMigracionLista = configRes.tablaLista && buzonRes.tablaLista;
            this.sugerencias = buzonRes.data;

            await this.generarQrsMesas(mesas);
            await this.actualizarPreviewWifiQr();
        } finally {
            this.cargando = false;
            this.cd.detectChanges();
        }
    }

    async regenerarUrlsConDominio(): Promise<void> {
        const mesas = await this.cartaService.obtenerMesasConQr(this.baseOrigin);
        await this.generarQrsMesas(mesas);
        this.cd.detectChanges();
    }

    private async generarQrsMesas(mesas: MesaQrInfo[]): Promise<void> {
        const rendered: MesaQrRender[] = [];
        for (const m of mesas) {
            let qrDataUrl = '';
            try {
                qrDataUrl = await QRCode.toDataURL(m.url, {
                    width: 240,
                    margin: 2,
                    color: { dark: '#0f172a', light: '#ffffff' }
                });
            } catch {}
            rendered.push({ ...m, qrDataUrl });
        }
        this.mesasQr = rendered;
    }

    get mesasQrFiltradas(): MesaQrRender[] {
        if (this.filtroPiso === 'todos') return this.mesasQr;
        return this.mesasQr.filter((m) => String(m.piso) === this.filtroPiso);
    }

    async copiarUrl(url: string, label: string): Promise<void> {
        try {
            await navigator.clipboard.writeText(url);
            this.messageService.add({
                severity: 'success',
                summary: 'Enlace copiado',
                detail: `${label} listo para compartir o probar.`,
                life: 2400
            });
        } catch {
            this.messageService.add({ severity: 'warn', summary: 'Aviso', detail: url, life: 4000 });
        }
    }

    abrirVistaCliente(url: string): void {
        window.open(url, '_blank', 'noopener,noreferrer');
    }

    imprimirTodosLosQrs(): void {
        const cards = this.mesasQrFiltradas
            .map(
                (m) => `
                <div class="qr-print-card">
                    <div class="brand">${this.escapeHtml(this.config.nombre_local || 'Carta Digital')}</div>
                    <div class="mesa-num">MESA ${this.escapeHtml(m.numero)}</div>
                    <div class="piso">Piso ${this.escapeHtml(m.piso)}</div>
                    <img src="${m.qrDataUrl}" alt="QR Mesa ${this.escapeHtml(m.numero)}" />
                    <div class="cta">Escanea para ver la carta, pedir en tu mesa y acceder al WiFi</div>
                    <div class="code">Cód: ${this.escapeHtml(m.codigo_qr)}</div>
                </div>`
            )
            .join('');

        const win = window.open('', '_blank', 'width=960,height=780');
        if (!win) {
            this.messageService.add({
                severity: 'warn',
                summary: 'Ventana bloqueada',
                detail: 'Permite ventanas emergentes para abrir la hoja imprimible de QRs.',
                life: 3500
            });
            return;
        }

        win.document.write(`
            <!doctype html>
            <html lang="es">
            <head>
                <meta charset="utf-8" />
                <title>QRs de Mesas - ${this.escapeHtml(this.config.nombre_local)}</title>
                <style>
                    body { font-family: 'Segoe UI', Arial, sans-serif; margin: 18px; color: #0f172a; }
                    .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; }
                    .qr-print-card {
                        border: 2px solid #0369a1;
                        border-radius: 16px;
                        padding: 16px 12px;
                        text-align: center;
                        page-break-inside: avoid;
                    }
                    .brand { font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.08em; color: #0369a1; }
                    .mesa-num { font-size: 26px; font-weight: 900; margin-top: 4px; color: #0f172a; }
                    .piso { font-size: 11px; font-weight: 700; color: #64748b; margin-bottom: 8px; }
                    img { width: 170px; height: 170px; display: block; margin: 0 auto 8px; }
                    .cta { font-size: 11px; font-weight: 600; color: #334155; line-height: 1.35; }
                    .code { margin-top: 6px; font-size: 10px; font-family: monospace; color: #64748b; }
                    @media print { body { margin: 8mm; } }
                </style>
            </head>
            <body>
                <div class="grid">${cards}</div>
                <script>window.onload = () => { setTimeout(() => window.print(), 300); };</script>
            </body>
            </html>
        `);
        win.document.close();
    }

    private escapeHtml(str: string): string {
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    async onSeleccionarPortada(event: Event): Promise<void> {
        const input = event.target as HTMLInputElement;
        const file = input?.files?.[0];
        if (!file) return;
        this.subiendoPortada = true;
        try {
            const { url } = await this.cartaService.subirImagenPortada(file);
            this.config.portada_url = url;
            this.messageService.add({
                severity: 'success',
                summary: 'Portada cargada',
                detail: 'Haz clic en "Guardar Configuración" para publicar la foto del negocio.',
                life: 3200
            });
        } catch (err: any) {
            this.messageService.add({
                severity: 'error',
                summary: 'Error',
                detail: err?.message || 'No se pudo cargar la foto de portada.',
                life: 3500
            });
        } finally {
            this.subiendoPortada = false;
            if (input) input.value = '';
            this.cd.detectChanges();
        }
    }

    quitarPortada(): void {
        this.config.portada_url = '';
    }

    async actualizarPreviewWifiQr(): Promise<void> {
        if (!this.config.wifi_ssid) {
            this.wifiQrPreview = null;
            return;
        }
        try {
            const payload = this.cartaService.construirCadenaWifiQr(this.config);
            this.wifiQrPreview = await QRCode.toDataURL(payload, { width: 180, margin: 2 });
        } catch {
            this.wifiQrPreview = null;
        }
    }

    async guardarConfig(): Promise<void> {
        this.guardandoConfig = true;
        try {
            const res = await this.cartaService.guardarConfigCarta(this.config);
            await this.actualizarPreviewWifiQr();
            if (res.success) {
                this.tablaMigracionLista = true;
                this.messageService.add({
                    severity: 'success',
                    summary: 'Guardado',
                    detail: 'Configuración de Carta QR, WiFi y Reseñas actualizada.',
                    life: 3000
                });
            } else {
                this.messageService.add({
                    severity: 'warn',
                    summary: 'Guardado local',
                    detail: res.error || 'No se pudo guardar en nube.',
                    life: 5000
                });
            }
        } finally {
            this.guardandoConfig = false;
            this.cd.detectChanges();
        }
    }

    // ─── Buzón ──────────────────────────────────────────────────────────────────

    get sugerenciasNoLeidas(): number {
        return this.sugerencias.filter((s) => !s.leido).length;
    }

    get promedioEstrellas(): string {
        if (this.sugerencias.length === 0) return '—';
        const avg = this.sugerencias.reduce((acc, s) => acc + (Number(s.calificacion) || 0), 0) / this.sugerencias.length;
        return avg.toFixed(1);
    }

    get sugerenciasFiltradas(): SugerenciaBuzon[] {
        if (this.filtroBuzon === 'todos') return this.sugerencias;
        if (this.filtroBuzon === 'no_leidos') return this.sugerencias.filter((s) => !s.leido);
        return this.sugerencias.filter((s) => s.tipo === this.filtroBuzon);
    }

    async toggleLeido(sug: SugerenciaBuzon): Promise<void> {
        if (!sug.id) return;
        const next = !sug.leido;
        sug.leido = next;
        await this.cartaService.marcarSugerenciaLeida(sug.id, next);
    }

    async eliminarSugerencia(sug: SugerenciaBuzon): Promise<void> {
        if (!sug.id) return;
        const ok = await this.cartaService.eliminarSugerencia(sug.id);
        if (ok) {
            this.sugerencias = this.sugerencias.filter((s) => s.id !== sug.id);
            this.messageService.add({ severity: 'info', summary: 'Eliminado', detail: 'Mensaje quitado del buzón.', life: 2200 });
        }
    }
}
