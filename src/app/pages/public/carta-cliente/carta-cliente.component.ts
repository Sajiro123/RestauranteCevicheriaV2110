import { CommonModule } from '@angular/common';
import {
    ChangeDetectorRef,
    Component,
    CUSTOM_ELEMENTS_SCHEMA,
    ElementRef,
    OnDestroy,
    OnInit,
    ViewChild
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import * as QRCode from 'qrcode';
import {
    ConfigCartaCliente,
    ItemSolicitudMesa,
    MesaQrInfo,
    PlatoCarta,
    SolicitudPedidoMesa,
    TipoSugerencia
} from '../../../model/CartaCliente';
import { CartaClienteService } from '../../service/carta-cliente.service';

interface CartItem extends ItemSolicitudMesa {
    imagen?: string | null;
    key: string;
}

const LAST_SOLICITUD_KEY = 'willy_ultima_solicitud_mesa_v1';
const LAST_SEND_TS_KEY = 'willy_ultimo_envio_carta_ts';

@Component({
    selector: 'app-carta-cliente',
    standalone: true,
    imports: [CommonModule, FormsModule],
    schemas: [CUSTOM_ELEMENTS_SCHEMA],
    templateUrl: './carta-cliente.component.html',
    styleUrls: ['./carta-cliente.component.scss']
})
export class CartaClienteComponent implements OnInit, OnDestroy {
    @ViewChild('stage3dCard') stage3dCardRef?: ElementRef<HTMLDivElement>;
    @ViewChild('stage3dExpandedCard') stage3dExpandedCardRef?: ElementRef<HTMLDivElement>;
    @ViewChild('rechazoModalBtn') rechazoModalBtnRef?: ElementRef<HTMLButtonElement>;

    cargando = true;
    vistaActiva: 'inicio' | 'carta' = 'inicio';
    readonly DEFAULT_PORTADA_URL = 'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?q=80&w=1400&auto=format&fit=crop';
    config: ConfigCartaCliente | null = null;
    empresaLogo: string | null = null;

    // Identificación de mesa por QR
    mesaValida = false;
    mesaActual: MesaQrInfo | null = null;
    mensajeMesa: string | null = null;
    codigoQrUrl: string | null = null;

    // Catálogo
    platos: PlatoCarta[] = [];
    categorias: Array<{ idcategoria: number; nombre: string }> = [];
    toppingsDisponibles: Array<{ idtoppings: number; nombre: string }> = [];
    categoriaActiva: 'top' | 'todos' | number = 'top';
    busqueda = '';

    // Detalle de plato + visor 3D
    platoDetalle: PlatoCarta | null = null;
    cantidadDetalle = 1;
    paraLlevarDetalle = false;
    notaDetalle = '';
    toppingsDetalleIds = new Set<number>();
    gyroActivo = false;
    autoRotar3d = true;
    vista3dExpandida = false;
    expandidoDirecto = false;
    modelViewerCargado = false;
    private isDragging3d = false;
    private startX3d = 0;
    private startY3d = 0;
    private rotX = 0;
    private rotY = 0;
    private gyroHandler: ((ev: DeviceOrientationEvent) => void) | null = null;

    // Carrito
    carrito: CartItem[] = [];
    mostrarCarrito = false;
    editingCartKey: string | null = null;
    nombreCliente = '';
    comentarioPedido = '';
    enviandoPedido = false;
    errorPedido: string | null = null;

    // Seguimiento en vivo de la solicitud enviada
    solicitudActiva: SolicitudPedidoMesa | null = null;
    mostrarAvisoRechazo = false;
    trackerFocused = false;
    private trackerFocusTimer: any = null;
    private solicitudChannel: any = null;
    private solicitudPollTimer: any = null;

    // Modales de acciones del local (WiFi / Sugerencias)
    mostrarWifiModal = false;
    wifiQrDataUrl: string | null = null;
    wifiCopiado = false;

    mostrarBuzonModal = false;
    buzonTipo: TipoSugerencia = 'sugerencia';
    buzonCalificacion = 5;
    buzonMensaje = '';
    buzonNombre = '';
    buzonTelefono = '';
    enviandoBuzon = false;
    buzonEnviadoOk = false;
    buzonError: string | null = null;

    // Toast ligero interno sin dependencias pesadas
    toastMensaje: string | null = null;
    toastTipo: 'ok' | 'warn' | 'err' = 'ok';
    private toastTimer: any = null;

    constructor(
        private route: ActivatedRoute,
        private cartaService: CartaClienteService,
        private cd: ChangeDetectorRef
    ) {}

    async ngOnInit(): Promise<void> {
        const params = this.route.snapshot.queryParamMap;
        const mesaParam = params.get('mesa') || params.get('m');
        const keyParam = params.get('k') || params.get('token');
        const forceRefreshLogo = params.get('refreshLogo') === '1';
        this.codigoQrUrl = keyParam;

        // Pintar logo, portada y config desde caché al instante (0 ms) mientras se sincroniza en red
        const cached = this.cartaService.leerConfigLocalSync();
        this.config = cached.config;
        this.empresaLogo = cached.empresaLogo;
        if (this.config?.wifi_ssid) {
            this.generarQrWifi();
        }

        try {
            const [configRes, catalogo, validacionMesa] = await Promise.all([
                this.cartaService.obtenerConfigCarta(forceRefreshLogo),
                this.cartaService.obtenerCatalogoCartaPublica(),
                this.cartaService.validarMesaDesdeQr(mesaParam, keyParam)
            ]);

            this.config = configRes.config;
            this.empresaLogo = configRes.empresaLogo;
            this.platos = catalogo.platos;
            this.categorias = catalogo.categorias;
            this.toppingsDisponibles = catalogo.toppings;

            this.mesaValida = validacionMesa.valida;
            this.mesaActual = validacionMesa.mesa || null;
            this.mensajeMesa = validacionMesa.motivo || null;

            if (this.config.wifi_ssid) {
                this.generarQrWifi();
            }

            // Restaurar solicitud pendiente previa si pertenece a esta misma mesa y es reciente (< 3h)
            await this.restaurarSolicitudReciente();
        } catch (err) {
            console.error('[CartaCliente] Error inicializando carta:', err);
            this.mostrarToast('No se pudo cargar la carta completa. Intenta recargar.', 'err');
        } finally {
            this.cargando = false;
            this.cd.detectChanges();
        }
    }

    ngOnDestroy(): void {
        this.detenerGyro();
        this.detenerSeguimientoSolicitud();
        if (this.toastTimer) clearTimeout(this.toastTimer);
        if (this.trackerFocusTimer) clearTimeout(this.trackerFocusTimer);
    }

    get portadaNegocioUrl(): string {
        return this.config?.portada_url || this.DEFAULT_PORTADA_URL;
    }

    entrarALaCarta(): void {
        this.vistaActiva = 'carta';
        if (typeof window !== 'undefined') {
            window.scrollTo({ top: 0, behavior: 'smooth' });
        }
    }

    volverAlInicio(): void {
        this.vistaActiva = 'inicio';
        if (typeof window !== 'undefined') {
            window.scrollTo({ top: 0, behavior: 'smooth' });
        }
    }

    // ─── Filtrado de Carta ──────────────────────────────────────────────────────

    get platosDestacados(): PlatoCarta[] {
        return [...this.platos]
            .filter((p) => p.disponible_hoy)
            .sort((a, b) => (b.popularidad || 0) - (a.popularidad || 0))
            .slice(0, 12);
    }

    get platosVisibles(): PlatoCarta[] {
        const q = this.normalizarTexto(this.busqueda);
        if (q) {
            return this.platos.filter(
                (p) =>
                    this.normalizarTexto(p.nombre).includes(q) ||
                    this.normalizarTexto(p.categoriaNombre).includes(q) ||
                    this.normalizarTexto(p.descripcion_carta || '').includes(q) ||
                    String(p.numero_carta || '').includes(q)
            );
        }
        if (this.categoriaActiva === 'top') {
            return this.platosDestacados.length > 0 ? this.platosDestacados : this.platos.slice(0, 12);
        }
        if (this.categoriaActiva === 'todos') {
            return this.platos;
        }
        return this.platos.filter((p) => p.idcategoria === this.categoriaActiva);
    }

    private normalizarTexto(s: string): string {
        return (s || '')
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .trim();
    }

    seleccionarCategoria(cat: 'top' | 'todos' | number): void {
        this.categoriaActiva = cat;
        this.busqueda = '';
    }

    // ─── Visor 3D de Plato y Personalización ────────────────────────────────────

    abrirDetallePlato(plato: PlatoCarta): void {
        this.editingCartKey = null;
        this.vista3dExpandida = false;
        this.expandidoDirecto = false;
        this.platoDetalle = plato;
        this.cantidadDetalle = 1;
        this.paraLlevarDetalle = false;
        this.notaDetalle = '';
        this.toppingsDetalleIds.clear();
        this.rotX = 0;
        this.rotY = 0;
        this.autoRotar3d = true;
        this.detenerGyro();

        if (plato.modelo_3d_url) {
            this.cargarScriptModelViewer();
        }

        setTimeout(() => this.aplicarTransform3d(0, 0, 50, 50), 30);
    }

    editarItemCarrito(item: CartItem): void {
        const plato = this.platos.find((p) => p.idproducto === item.idproducto);
        if (!plato) return;
        this.mostrarCarrito = false;
        this.vista3dExpandida = false;
        this.editingCartKey = item.key;
        this.platoDetalle = plato;
        this.cantidadDetalle = item.cantidad;
        this.paraLlevarDetalle = !!item.para_llevar;
        this.notaDetalle = item.nota || '';
        this.toppingsDetalleIds = new Set((item.toppings || []).map((t) => t.idtoppings));
        this.rotX = 0;
        this.rotY = 0;
        this.autoRotar3d = true;
        this.detenerGyro();

        if (plato.modelo_3d_url) {
            this.cargarScriptModelViewer();
        }

        setTimeout(() => this.aplicarTransform3d(0, 0, 50, 50), 30);
    }

    cerrarDetallePlato(): void {
        this.detenerGyro();
        this.vista3dExpandida = false;
        this.expandidoDirecto = false;
        this.platoDetalle = null;
        this.editingCartKey = null;
    }

    expandirPlatoDirecto(plato: PlatoCarta, event: Event): void {
        event.stopPropagation();
        this.abrirDetallePlato(plato);
        this.expandidoDirecto = true;
        this.vista3dExpandida = true;
        setTimeout(() => this.aplicarTransform3d(0, 0, 50, 50), 30);
    }

    abrirVista3dExpandida(): void {
        if (!this.platoDetalle) return;
        this.expandidoDirecto = false;
        this.vista3dExpandida = true;
        setTimeout(() => this.aplicarTransform3d(this.rotX, this.rotY, 50, 50), 30);
    }

    cerrarVista3dExpandida(irAPedir: boolean = false): void {
        if (this.expandidoDirecto && !irAPedir) {
            this.cerrarDetallePlato();
            return;
        }
        this.vista3dExpandida = false;
        this.expandidoDirecto = false;
        setTimeout(() => this.aplicarTransform3d(this.rotX, this.rotY, 50, 50), 30);
    }

    private cargarScriptModelViewer(): void {
        if (this.modelViewerCargado || typeof document === 'undefined') return;
        if (customElements.get('model-viewer')) {
            this.modelViewerCargado = true;
            return;
        }
        const script = document.createElement('script');
        script.type = 'module';
        script.src = 'https://ajax.googleapis.com/ajax/libs/model-viewer/3.5.0/model-viewer.min.js';
        script.onload = () => {
            this.modelViewerCargado = true;
            this.cd.detectChanges();
        };
        document.head.appendChild(script);
    }

    on3dPointerDown(event: PointerEvent): void {
        this.autoRotar3d = false;
        this.isDragging3d = true;
        this.startX3d = event.clientX;
        this.startY3d = event.clientY;
        (event.currentTarget as HTMLElement)?.setPointerCapture?.(event.pointerId);
    }

    on3dPointerMove(event: PointerEvent): void {
        const el = (event.currentTarget as HTMLElement) || this.stage3dCardRef?.nativeElement;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const px = Math.max(0, Math.min(1, (event.clientX - rect.left) / Math.max(rect.width, 1)));
        const py = Math.max(0, Math.min(1, (event.clientY - rect.top) / Math.max(rect.height, 1)));

        if (this.isDragging3d) {
            const dx = event.clientX - this.startX3d;
            const dy = event.clientY - this.startY3d;
            this.startX3d = event.clientX;
            this.startY3d = event.clientY;
            this.rotY = Math.max(-28, Math.min(28, this.rotY + dx * 0.28));
            this.rotX = Math.max(-22, Math.min(22, this.rotX - dy * 0.25));
            this.aplicarTransform3d(this.rotX, this.rotY, px * 100, py * 100);
        } else if (event.pointerType === 'mouse') {
            this.autoRotar3d = false;
            const ry = (px - 0.5) * 26;
            const rx = (0.5 - py) * 20;
            this.rotX = rx;
            this.rotY = ry;
            this.aplicarTransform3d(rx, ry, px * 100, py * 100);
        }
    }

    on3dPointerUp(): void {
        this.isDragging3d = false;
    }

    on3dPointerLeave(): void {
        if (!this.isDragging3d && !this.gyroActivo) {
            this.rotX = 0;
            this.rotY = 0;
            this.aplicarTransform3d(0, 0, 50, 50);
        }
    }

    resetearVista3d(): void {
        this.detenerGyro();
        this.rotX = 0;
        this.rotY = 0;
        this.autoRotar3d = !this.autoRotar3d;
        this.aplicarTransform3d(0, 0, 50, 50);
    }

    async toggleGiroscopio3d(): Promise<void> {
        if (this.gyroActivo) {
            this.detenerGyro();
            return;
        }
        if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
            this.mostrarToast('Tu dispositivo no reporta giroscopio; arrastra con el dedo sobre la imagen.', 'warn');
            return;
        }
        try {
            const devOrient: any = DeviceOrientationEvent;
            if (typeof devOrient.requestPermission === 'function') {
                const perm = await devOrient.requestPermission();
                if (perm !== 'granted') {
                    this.mostrarToast('Permiso de sensor no concedido; puedes rotar deslizando con el dedo.', 'warn');
                    return;
                }
            }
            this.autoRotar3d = false;
            this.gyroActivo = true;
            this.gyroHandler = (ev: DeviceOrientationEvent) => {
                const beta = Math.max(-22, Math.min(22, ((ev.beta || 45) - 45) * 0.55));
                const gamma = Math.max(-26, Math.min(26, (ev.gamma || 0) * 0.65));
                const gx = 50 + (gamma / 26) * 35;
                const gy = 50 + (beta / 22) * 35;
                this.aplicarTransform3d(-beta, gamma, gx, gy);
            };
            window.addEventListener('deviceorientation', this.gyroHandler);
        } catch {
            this.mostrarToast('Arrastra con el dedo sobre la foto para explorar en 3D.', 'warn');
        }
    }

    private detenerGyro(): void {
        this.gyroActivo = false;
        if (this.gyroHandler && typeof window !== 'undefined') {
            window.removeEventListener('deviceorientation', this.gyroHandler);
            this.gyroHandler = null;
        }
    }

    private aplicarTransform3d(rx: number, ry: number, gx: number, gy: number): void {
        const targets = [this.stage3dCardRef?.nativeElement, this.stage3dExpandedCardRef?.nativeElement];
        for (const el of targets) {
            if (!el) continue;
            el.style.setProperty('--rx', `${rx.toFixed(2)}deg`);
            el.style.setProperty('--ry', `${ry.toFixed(2)}deg`);
            el.style.setProperty('--gx', `${gx.toFixed(1)}%`);
            el.style.setProperty('--gy', `${gy.toFixed(1)}%`);
        }
    }

    toggleToppingDetalle(idtoppings: number): void {
        if (this.toppingsDetalleIds.has(idtoppings)) {
            this.toppingsDetalleIds.delete(idtoppings);
        } else {
            this.toppingsDetalleIds.add(idtoppings);
        }
    }

    // ─── Carrito ────────────────────────────────────────────────────────────────

    get totalUnidadesCarrito(): number {
        return this.carrito.reduce((acc, i) => acc + i.cantidad, 0);
    }

    get totalCarrito(): number {
        return this.carrito.reduce((acc, i) => acc + i.subtotal, 0);
    }

    getCantidadPlatoEnCarrito(idproducto: number): number {
        return this.carrito
            .filter((i) => i.idproducto === idproducto)
            .reduce((acc, i) => acc + i.cantidad, 0);
    }

    agregarRapido(plato: PlatoCarta, event: Event): void {
        event.stopPropagation();
        if (!plato.disponible_hoy) return;
        // La primera vez siempre abre el detalle con vista 3D y preferencias para que no pase desapercibido
        if (this.getCantidadPlatoEnCarrito(plato.idproducto) === 0) {
            this.abrirDetallePlato(plato);
            return;
        }
        this.agregarAlCarrito(plato, 1, false, '', []);
        this.mostrarToast(`+1 ${plato.nombre} · Toca el plato para ver 3D o personalizar`, 'ok');
    }

    restarRapido(plato: PlatoCarta, event: Event): void {
        event.stopPropagation();
        const idx = this.carrito.findIndex((c) => c.idproducto === plato.idproducto);
        if (idx === -1) return;
        const item = this.carrito[idx];
        if (item.cantidad > 1) {
            item.cantidad -= 1;
            item.subtotal = item.cantidad * item.preciounitario;
        } else {
            this.carrito.splice(idx, 1);
        }
    }

    confirmarAgregarDesdeDetalle(): void {
        if (!this.platoDetalle || !this.platoDetalle.disponible_hoy) return;
        const tops = this.toppingsDisponibles.filter((t) => this.toppingsDetalleIds.has(t.idtoppings));
        const estabaEditando = !!this.editingCartKey;
        if (this.editingCartKey) {
            this.carrito = this.carrito.filter((c) => c.key !== this.editingCartKey);
        }
        this.agregarAlCarrito(this.platoDetalle, this.cantidadDetalle, this.paraLlevarDetalle, this.notaDetalle, tops);
        this.mostrarToast(
            estabaEditando ? `${this.platoDetalle.nombre} actualizado` : `${this.cantidadDetalle}× ${this.platoDetalle.nombre} agregado`,
            'ok'
        );
        this.cerrarDetallePlato();
        if (estabaEditando) {
            this.mostrarCarrito = true;
        }
    }

    private agregarAlCarrito(
        plato: PlatoCarta,
        cantidad: number,
        paraLlevar: boolean,
        nota: string,
        toppings: Array<{ idtoppings: number; nombre: string }>
    ): void {
        const topKey = toppings
            .map((t) => t.idtoppings)
            .sort((a, b) => a - b)
            .join(',');
        const key = `${plato.idproducto}|${paraLlevar ? 1 : 0}|${nota.trim().toLowerCase()}|${topKey}`;
        const existing = this.carrito.find((c) => c.key === key);
        if (existing) {
            existing.cantidad += cantidad;
            existing.subtotal = existing.cantidad * existing.preciounitario;
        } else {
            this.carrito.push({
                key,
                idproducto: plato.idproducto,
                nombre: plato.nombre,
                cantidad,
                preciounitario: plato.preciounitario,
                subtotal: cantidad * plato.preciounitario,
                para_llevar: paraLlevar,
                nota: nota.trim() || undefined,
                toppings: toppings.length > 0 ? toppings : undefined,
                imagen: plato.imagen
            });
        }
    }

    cambiarCantidadCarrito(item: CartItem, delta: number): void {
        const next = item.cantidad + delta;
        if (next <= 0) {
            this.carrito = this.carrito.filter((c) => c.key !== item.key);
        } else {
            item.cantidad = next;
            item.subtotal = item.cantidad * item.preciounitario;
        }
    }

    // ─── Envío al Mesero y Seguimiento en Vivo ──────────────────────────────────

    async enviarPedidoAlMesero(): Promise<void> {
        this.errorPedido = null;
        if (!this.mesaValida || !this.mesaActual) {
            this.errorPedido = this.mensajeMesa || 'Escanea el QR de tu mesa para enviar pedidos.';
            return;
        }
        if (!this.config?.pedidos_qr_activos) {
            this.errorPedido = 'En este momento los pedidos desde QR están pausados. Llama a tu mesero.';
            return;
        }
        if (this.carrito.length === 0) {
            this.errorPedido = 'Agrega al menos un plato antes de enviar.';
            return;
        }

        // Protección anti-envío repetido accidental (20 segundos)
        try {
            const prevTs = Number(localStorage.getItem(LAST_SEND_TS_KEY) || '0');
            const diffSec = Math.floor((Date.now() - prevTs) / 1000);
            if (prevTs > 0 && diffSec < 20) {
                this.errorPedido = `Espera ${20 - diffSec} segundos antes de enviar otra solicitud.`;
                return;
            }
        } catch {}

        this.enviandoPedido = true;
        try {
            const itemsClean: ItemSolicitudMesa[] = this.carrito.map(({ key: _, imagen: __, ...rest }) => rest);
            const res = await this.cartaService.crearSolicitudMesa({
                idmesa: this.mesaActual.idmesa ?? null,
                numero_mesa: this.mesaActual.numero,
                piso: this.mesaActual.piso,
                codigo_qr_usado: this.codigoQrUrl,
                nombre_cliente: this.nombreCliente.trim() || null,
                comentario: this.comentarioPedido.trim() || null,
                items: itemsClean,
                total: this.totalCarrito
            });

            if (!res.success || !res.data) {
                this.errorPedido = res.error || 'No se pudo enviar tu pedido. Intenta nuevamente.';
                return;
            }

            try {
                localStorage.setItem(LAST_SEND_TS_KEY, String(Date.now()));
                localStorage.setItem(
                    LAST_SOLICITUD_KEY,
                    JSON.stringify({ id: res.data.id, mesa: this.mesaActual.numero, ts: Date.now() })
                );
            } catch {}

            this.solicitudActiva = res.data;
            this.carrito = [];
            this.comentarioPedido = '';
            this.mostrarCarrito = false;
            this.iniciarSeguimientoSolicitud(res.data.id!);
            this.mostrarToast('Pedido enviado. Tu mesero lo confirmará en segundos.', 'ok');
            this.enfocarTrackerSolicitud();
        } finally {
            this.enviandoPedido = false;
            this.cd.detectChanges();
        }
    }

    private async restaurarSolicitudReciente(): Promise<void> {
        if (!this.mesaActual) return;
        try {
            const raw = localStorage.getItem(LAST_SOLICITUD_KEY);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            if (!parsed?.id || String(parsed.mesa) !== String(this.mesaActual.numero)) return;
            if (Date.now() - Number(parsed.ts || 0) > 3 * 60 * 60 * 1000) return;

            const sol = await this.cartaService.obtenerSolicitudPorId(Number(parsed.id));
            if (sol && (sol.estado === 'pendiente' || sol.estado === 'aceptado' || sol.estado === 'rechazado')) {
                this.solicitudActiva = sol;
                if (sol.estado === 'pendiente') {
                    this.iniciarSeguimientoSolicitud(sol.id!);
                } else if (sol.estado === 'rechazado') {
                    this.mostrarAvisoRechazo = true;
                    this.enfocarTrackerSolicitud();
                    setTimeout(() => {
                        this.rechazoModalBtnRef?.nativeElement?.focus();
                    }, 100);
                }
            }
        } catch {}
    }

    private aplicarActualizacionSolicitud(updated: SolicitudPedidoMesa): void {
        const estadoAnterior = this.solicitudActiva?.estado;
        this.solicitudActiva = updated;

        if (updated.estado !== 'pendiente') {
            this.detenerSeguimientoSolicitud();
        }

        if (updated.estado === 'rechazado' && estadoAnterior !== 'rechazado') {
            this.platoDetalle = null;
            this.mostrarCarrito = false;
            this.mostrarWifiModal = false;
            this.mostrarBuzonModal = false;
            this.mostrarAvisoRechazo = true;
            try {
                navigator.vibrate?.([140, 70, 140]);
            } catch {}
            this.cd.detectChanges();
            this.enfocarTrackerSolicitud();
            setTimeout(() => {
                this.rechazoModalBtnRef?.nativeElement?.focus();
            }, 80);
            return;
        }

        if (updated.estado === 'aceptado' && estadoAnterior !== 'aceptado') {
            this.mostrarToast('¡Tu pedido fue confirmado por el mesero!', 'ok');
            this.enfocarTrackerSolicitud();
        }

        this.cd.detectChanges();
    }

    private enfocarTrackerSolicitud(): void {
        this.trackerFocused = true;
        if (this.trackerFocusTimer) clearTimeout(this.trackerFocusTimer);
        this.trackerFocusTimer = setTimeout(() => {
            this.trackerFocused = false;
            this.cd.detectChanges();
        }, 3500);

        setTimeout(() => {
            const el = document.getElementById('solicitud-tracker');
            if (el) {
                el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                el.focus({ preventScroll: true });
            } else if (typeof window !== 'undefined') {
                window.scrollTo({ top: 0, behavior: 'smooth' });
            }
        }, 60);
    }

    cerrarAvisoRechazo(irACarta: boolean = false): void {
        this.mostrarAvisoRechazo = false;
        if (irACarta) {
            this.vistaActiva = 'carta';
        }
        this.cd.detectChanges();
        this.enfocarTrackerSolicitud();
    }

    private iniciarSeguimientoSolicitud(solicitudId: number): void {
        this.detenerSeguimientoSolicitud();
        this.solicitudChannel = this.cartaService.suscribirEstadoSolicitudCliente(solicitudId, (updated) => {
            this.aplicarActualizacionSolicitud(updated);
        });

        // Polling respaldo cada 5s mientras siga pendiente
        this.solicitudPollTimer = setInterval(async () => {
            if (!this.solicitudActiva || this.solicitudActiva.estado !== 'pendiente') {
                this.detenerSeguimientoSolicitud();
                return;
            }
            const fresh = await this.cartaService.obtenerSolicitudPorId(solicitudId);
            if (fresh) {
                this.aplicarActualizacionSolicitud(fresh);
            }
        }, 5000);
    }

    private detenerSeguimientoSolicitud(): void {
        if (this.solicitudPollTimer) {
            clearInterval(this.solicitudPollTimer);
            this.solicitudPollTimer = null;
        }
        if (this.solicitudChannel) {
            try {
                this.solicitudChannel.unsubscribe?.();
            } catch {}
            this.solicitudChannel = null;
        }
    }

    ocultarEstadoSolicitud(): void {
        this.solicitudActiva = null;
        try {
            localStorage.removeItem(LAST_SOLICITUD_KEY);
        } catch {}
    }

    // ─── WiFi, Google Reviews y Buzón de Sugerencias ────────────────────────────

    async abrirWifiModal(): Promise<void> {
        this.wifiCopiado = false;
        this.mostrarWifiModal = true;
        if (this.config?.wifi_ssid && !this.wifiQrDataUrl) {
            await this.generarQrWifi();
        }
    }

    private async generarQrWifi(): Promise<void> {
        if (!this.config) return;
        try {
            const payload = this.cartaService.construirCadenaWifiQr(this.config);
            this.wifiQrDataUrl = await QRCode.toDataURL(payload, {
                width: 220,
                margin: 2,
                color: { dark: '#0f172a', light: '#ffffff' }
            });
        } catch {
            this.wifiQrDataUrl = null;
        }
    }

    async copiarClaveWifi(): Promise<void> {
        const pass = this.config?.wifi_password || '';
        if (!pass) return;
        try {
            await navigator.clipboard.writeText(pass);
            this.wifiCopiado = true;
            this.mostrarToast('Contraseña WiFi copiada al portapapeles', 'ok');
            setTimeout(() => {
                this.wifiCopiado = false;
                this.cd.detectChanges();
            }, 3000);
        } catch {
            this.mostrarToast('Copia la clave manualmente desde el recuadro.', 'warn');
        }
    }

    abrirResenaGoogle(): void {
        const url = (this.config?.google_review_url || '').trim();
        if (!url) {
            this.mostrarToast('El enlace de reseñas de Google aún no está configurado.', 'warn');
            return;
        }
        window.open(url, '_blank', 'noopener,noreferrer');
    }

    abrirBuzonModal(): void {
        this.buzonEnviadoOk = false;
        this.buzonError = null;
        this.mostrarBuzonModal = true;
    }

    async enviarBuzon(): Promise<void> {
        this.buzonError = null;
        if (!this.buzonMensaje.trim()) {
            this.buzonError = 'Cuéntanos brevemente tu sugerencia o experiencia.';
            return;
        }
        this.enviandoBuzon = true;
        try {
            const res = await this.cartaService.enviarSugerencia({
                numero_mesa: this.mesaActual?.numero || null,
                tipo: this.buzonTipo,
                calificacion: this.buzonCalificacion,
                mensaje: this.buzonMensaje.trim(),
                nombre_contacto: this.buzonNombre.trim() || null,
                telefono_contacto: this.buzonTelefono.trim() || null
            });

            if (!res.success) {
                this.buzonError = res.error || 'No se pudo enviar tu mensaje.';
                return;
            }

            this.buzonEnviadoOk = true;
            this.buzonMensaje = '';
            this.mostrarToast('¡Gracias! Recibimos tu mensaje en el buzón.', 'ok');
        } finally {
            this.enviandoBuzon = false;
            this.cd.detectChanges();
        }
    }

    private mostrarToast(msg: string, tipo: 'ok' | 'warn' | 'err' = 'ok'): void {
        this.toastMensaje = msg;
        this.toastTipo = tipo;
        if (this.toastTimer) clearTimeout(this.toastTimer);
        this.toastTimer = setTimeout(() => {
            this.toastMensaje = null;
            this.cd.detectChanges();
        }, 3200);
    }
}
