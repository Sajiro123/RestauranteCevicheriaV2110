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
    SeccionCarta,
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
    @ViewChild('rechazoModalBtn') rechazoModalBtnRef?: ElementRef<HTMLButtonElement>;
    @ViewChild('catStrip') catStripRef?: ElementRef<HTMLDivElement>;

    cargando = true;
    vistaActiva: 'inicio' | 'carta' = 'inicio';
    readonly DEFAULT_PORTADA_URL = 'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?q=80&w=1400&auto=format&fit=crop';
    config: ConfigCartaCliente | null = null;
    empresaLogo: string | null = null;

    // Identificación de mesa por QR (si no hay mesa en la URL, entra en modo Delivery)
    mesaValida = false;
    esDelivery = false;
    mesaActual: MesaQrInfo | null = null;
    mensajeMesa: string | null = null;
    codigoQrUrl: string | null = null;

    // Catálogo
    platos: PlatoCarta[] = [];
    categorias: Array<{ idcategoria: number; nombre: string }> = [];
    secciones: SeccionCarta[] = [];
    toppingsDisponibles: Array<{ idtoppings: number; nombre: string }> = [];
    categoriaActiva: string = 'top';
    busqueda = '';
    mostrarTodasCategorias = true;
    puedeDeslizarIzq = false;
    puedeDeslizarDer = false;
    private top10Ranking = new Map<number, number>();

    // Detalle de plato + visor de foto con zoom y modelo 3D
    platoDetalle: PlatoCarta | null = null;
    cantidadDetalle = 1;
    paraLlevarDetalle = false;
    notaDetalle = '';
    toppingsDetalleIds = new Set<number>();
    vista3dExpandida = false;
    expandidoDirecto = false;
    modoVistaMedia: 'foto' | '3d' = 'foto';
    modelo3dListo = false;
    modelViewerCargado = false;
    private modelosPrecalentados = new Set<string>();

    // Zoom y paneo interactivo de foto
    fotoZoom = 1;
    fotoPanX = 0;
    fotoPanY = 0;
    isFotoDragging = false;
    readonly MIN_FOTO_ZOOM = 1;
    readonly MAX_FOTO_ZOOM = 3.5;
    private panStartX = 0;
    private panStartY = 0;
    private panOriginX = 0;
    private panOriginY = 0;
    private activeFotoPointers = new Map<number, { x: number; y: number }>();
    private pinchStartDist = 0;
    private pinchStartZoom = 1;
    private lastFotoTapTs = 0;
    private didDragFoto = false;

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
            this.secciones = catalogo.secciones;
            this.toppingsDisponibles = catalogo.toppings;
            this.recalcularTop10();

            this.mesaValida = validacionMesa.valida;
            this.esDelivery = !!validacionMesa.esDelivery;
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
            setTimeout(() => this.actualizarScrollCategorias(), 60);
        }
    }

    ngOnDestroy(): void {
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
        setTimeout(() => this.actualizarScrollCategorias(), 80);
    }

    volverAlInicio(): void {
        this.vistaActiva = 'inicio';
        if (typeof window !== 'undefined') {
            window.scrollTo({ top: 0, behavior: 'smooth' });
        }
    }

    // ─── Filtrado de Carta y Top 10 ─────────────────────────────────────────────

    private recalcularTop10(): void {
        this.top10Ranking.clear();
        const candidatos = [...this.platos]
            .filter((p) => p.disponible_hoy && p.idcategoria !== 5 && p.idcategoria !== 7)
            .sort((a, b) => (b.popularidad || 0) - (a.popularidad || 0))
            .slice(0, 10);

        candidatos.forEach((p, idx) => {
            this.top10Ranking.set(p.idproducto, idx + 1);
        });
    }

    getTopRank(idproducto: number): number | null {
        return this.top10Ranking.get(idproducto) ?? null;
    }

    get categoriasEnUnaFila(): boolean {
        return !this.mostrarTodasCategorias || this.busqueda.trim().length > 0;
    }

    onBusquedaChange(): void {
        setTimeout(() => this.actualizarScrollCategorias(), 40);
    }

    toggleTodasCategorias(): void {
        if (this.busqueda.trim().length > 0) {
            this.busqueda = '';
            this.mostrarTodasCategorias = true;
        } else {
            this.mostrarTodasCategorias = !this.mostrarTodasCategorias;
        }
        setTimeout(() => this.actualizarScrollCategorias(), 40);
    }

    deslizarCategorias(dir: -1 | 1): void {
        const el = this.catStripRef?.nativeElement;
        if (!el) return;
        const step = Math.max(180, Math.round(el.clientWidth * 0.65));
        el.scrollBy({ left: dir * step, behavior: 'smooth' });
        setTimeout(() => this.actualizarScrollCategorias(), 260);
    }

    actualizarScrollCategorias(): void {
        const el = this.catStripRef?.nativeElement;
        if (!el || !this.categoriasEnUnaFila) {
            this.puedeDeslizarIzq = false;
            this.puedeDeslizarDer = false;
            return;
        }
        this.puedeDeslizarIzq = el.scrollLeft > 8;
        this.puedeDeslizarDer = el.scrollLeft + el.clientWidth < el.scrollWidth - 8;
    }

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
                    this.normalizarTexto(p.grupoCarta || p.categoriaNombre).includes(q) ||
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
        return this.platos.filter((p) => (p.grupoCartaKey || `cat-${p.idcategoria}`) === this.categoriaActiva);
    }

    private normalizarTexto(s: string): string {
        return (s || '')
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .trim();
    }

    seleccionarCategoria(cat: string): void {
        this.categoriaActiva = cat;
        this.busqueda = '';
    }

    // ─── Visor de Plato (Foto con Zoom / 3D Real) y Personalización ─────────────

    abrirDetallePlato(plato: PlatoCarta): void {
        this.editingCartKey = null;
        this.vista3dExpandida = false;
        this.expandidoDirecto = false;
        this.modelo3dListo = false;
        this.modoVistaMedia = plato.imagen ? 'foto' : (plato.modelo_3d_url ? '3d' : 'foto');
        this.platoDetalle = plato;
        this.cantidadDetalle = 1;
        this.paraLlevarDetalle = false;
        this.notaDetalle = '';
        this.toppingsDetalleIds.clear();
        this.resetearZoomFoto();

        if (plato.modelo_3d_url) {
            this.precargarModelo3d(plato.modelo_3d_url);
        }
    }

    editarItemCarrito(item: CartItem): void {
        const plato = this.platos.find((p) => p.idproducto === item.idproducto);
        if (!plato) return;
        this.mostrarCarrito = false;
        this.vista3dExpandida = false;
        this.expandidoDirecto = false;
        this.modelo3dListo = false;
        this.modoVistaMedia = plato.imagen ? 'foto' : (plato.modelo_3d_url ? '3d' : 'foto');
        this.editingCartKey = item.key;
        this.platoDetalle = plato;
        this.cantidadDetalle = item.cantidad;
        this.paraLlevarDetalle = !!item.para_llevar;
        this.notaDetalle = item.nota || '';
        this.toppingsDetalleIds = new Set((item.toppings || []).map((t) => t.idtoppings));
        this.resetearZoomFoto();

        if (plato.modelo_3d_url) {
            this.precargarModelo3d(plato.modelo_3d_url);
        }
    }

    cerrarDetallePlato(): void {
        this.resetearZoomFoto();
        this.vista3dExpandida = false;
        this.expandidoDirecto = false;
        this.modelo3dListo = false;
        this.platoDetalle = null;
        this.editingCartKey = null;
    }

    expandirPlatoDirecto(plato: PlatoCarta, event: Event): void {
        event.stopPropagation();
        this.abrirDetallePlato(plato);
        this.expandidoDirecto = true;
        this.modoVistaMedia = plato.modelo_3d_url ? '3d' : 'foto';
        this.modelo3dListo = !plato.modelo_3d_url;
        this.vista3dExpandida = true;
        this.resetearZoomFoto();
    }

    abrirVista3dExpandida(modo?: 'foto' | '3d'): void {
        if (!this.platoDetalle) return;
        this.expandidoDirecto = false;
        if (modo) {
            this.modoVistaMedia = modo;
        } else if (this.platoDetalle.modelo_3d_url) {
            this.modoVistaMedia = '3d';
        } else {
            this.modoVistaMedia = 'foto';
        }
        this.modelo3dListo = this.modoVistaMedia !== '3d' || !this.platoDetalle.modelo_3d_url;
        this.vista3dExpandida = true;
        this.resetearZoomFoto();
    }

    cambiarModoMedia(modo: 'foto' | '3d'): void {
        if (!this.platoDetalle) return;
        if (modo === '3d' && !this.platoDetalle.modelo_3d_url) return;
        this.modoVistaMedia = modo;
        this.resetearZoomFoto();
        if (modo === '3d') {
            this.modelo3dListo = false;
            this.precargarModelo3d(this.platoDetalle.modelo_3d_url);
        }
    }

    cerrarVista3dExpandida(irAPedir: boolean = false): void {
        if (this.expandidoDirecto && !irAPedir) {
            this.cerrarDetallePlato();
            return;
        }
        this.vista3dExpandida = false;
        this.expandidoDirecto = false;
        this.resetearZoomFoto();
    }

    onModelo3dLoaded(): void {
        this.modelo3dListo = true;
        this.cd.detectChanges();
    }

    private precargarModelo3d(url: string | null | undefined): void {
        this.cargarScriptModelViewer();
        if (!url || typeof fetch === 'undefined' || this.modelosPrecalentados.has(url)) return;
        this.modelosPrecalentados.add(url);
        fetch(url, { mode: 'cors' }).catch(() => {});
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

    // ─── Zoom y paneo real de fotografía ────────────────────────────────────────

    get fotoTransformStyle(): string {
        return `translate3d(${this.fotoPanX.toFixed(1)}px, ${this.fotoPanY.toFixed(1)}px, 0) scale(${this.fotoZoom.toFixed(3)})`;
    }

    resetearZoomFoto(): void {
        this.fotoZoom = 1;
        this.fotoPanX = 0;
        this.fotoPanY = 0;
        this.isFotoDragging = false;
        this.activeFotoPointers.clear();
        this.pinchStartDist = 0;
        this.didDragFoto = false;
    }

    ajustarZoomFoto(delta: number, container?: HTMLElement | null): void {
        const next = Math.max(this.MIN_FOTO_ZOOM, Math.min(this.MAX_FOTO_ZOOM, Number((this.fotoZoom + delta).toFixed(2))));
        this.fotoZoom = next;
        this.clampFotoPan(container);
    }

    toggleZoomFoto(container?: HTMLElement | null): void {
        if (this.fotoZoom > 1.05) {
            this.resetearZoomFoto();
        } else {
            this.fotoZoom = 2.2;
            this.fotoPanX = 0;
            this.fotoPanY = 0;
            this.clampFotoPan(container);
        }
    }

    onFotoWheel(event: WheelEvent): void {
        if (!this.platoDetalle?.imagen) return;
        event.preventDefault();
        const step = event.deltaY < 0 ? 0.35 : -0.35;
        this.ajustarZoomFoto(step, event.currentTarget as HTMLElement);
    }

    onFotoPointerDown(event: PointerEvent): void {
        if (!this.platoDetalle?.imagen) return;
        const el = event.currentTarget as HTMLElement;
        el?.setPointerCapture?.(event.pointerId);

        this.activeFotoPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

        if (this.activeFotoPointers.size === 2) {
            const pts = Array.from(this.activeFotoPointers.values());
            this.pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
            this.pinchStartZoom = this.fotoZoom;
            this.isFotoDragging = true;
            this.didDragFoto = true;
        } else if (this.activeFotoPointers.size === 1) {
            this.didDragFoto = false;
            this.panStartX = event.clientX;
            this.panStartY = event.clientY;
            this.panOriginX = this.fotoPanX;
            this.panOriginY = this.fotoPanY;
            this.isFotoDragging = this.fotoZoom > 1;
        }
    }

    onFotoPointerMove(event: PointerEvent): void {
        if (!this.activeFotoPointers.has(event.pointerId)) return;
        this.activeFotoPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        const el = event.currentTarget as HTMLElement;

        if (this.activeFotoPointers.size >= 2) {
            const pts = Array.from(this.activeFotoPointers.values());
            const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
            if (this.pinchStartDist > 10) {
                const nextZoom = this.pinchStartZoom * (dist / this.pinchStartDist);
                this.fotoZoom = Math.max(this.MIN_FOTO_ZOOM, Math.min(this.MAX_FOTO_ZOOM, nextZoom));
                this.clampFotoPan(el);
                this.didDragFoto = true;
            }
            return;
        }

        if (this.fotoZoom > 1 && this.isFotoDragging) {
            const dx = event.clientX - this.panStartX;
            const dy = event.clientY - this.panStartY;
            if (Math.hypot(dx, dy) > 4) {
                this.didDragFoto = true;
            }
            this.fotoPanX = this.panOriginX + dx;
            this.fotoPanY = this.panOriginY + dy;
            this.clampFotoPan(el);
        }
    }

    onFotoPointerUp(event: PointerEvent): void {
        const wasPresent = this.activeFotoPointers.delete(event.pointerId);
        if (!wasPresent) return;

        const el = event.currentTarget as HTMLElement;

        if (this.activeFotoPointers.size === 1) {
            const remaining = Array.from(this.activeFotoPointers.values())[0];
            this.panStartX = remaining.x;
            this.panStartY = remaining.y;
            this.panOriginX = this.fotoPanX;
            this.panOriginY = this.fotoPanY;
            this.pinchStartDist = 0;
            this.isFotoDragging = this.fotoZoom > 1;
            return;
        }

        this.isFotoDragging = false;
        this.pinchStartDist = 0;

        // Doble toque en celular para acercar/alejar rápidamente
        if (event.pointerType !== 'mouse' && !this.didDragFoto) {
            const now = Date.now();
            if (now - this.lastFotoTapTs < 300) {
                this.toggleZoomFoto(el);
                this.lastFotoTapTs = 0;
            } else {
                this.lastFotoTapTs = now;
            }
        }
    }

    private clampFotoPan(container?: HTMLElement | null): void {
        if (this.fotoZoom <= 1.01) {
            this.fotoZoom = 1;
            this.fotoPanX = 0;
            this.fotoPanY = 0;
            return;
        }
        const rect = container?.getBoundingClientRect();
        const w = rect?.width || (this.vista3dExpandida ? 520 : 310);
        const h = rect?.height || (this.vista3dExpandida ? 380 : 205);
        const maxX = ((this.fotoZoom - 1) * w) / 2;
        const maxY = ((this.fotoZoom - 1) * h) / 2;
        this.fotoPanX = Math.max(-maxX, Math.min(maxX, this.fotoPanX));
        this.fotoPanY = Math.max(-maxY, Math.min(maxY, this.fotoPanY));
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

    get puedeEnviarPedido(): boolean {
        return (this.mesaValida && !!this.mesaActual) || this.esDelivery;
    }

    async enviarPedidoAlMesero(): Promise<void> {
        this.errorPedido = null;
        if (!this.puedeEnviarPedido) {
            this.errorPedido = this.mensajeMesa || 'Escanea el QR de tu mesa para enviar pedidos.';
            return;
        }
        if (this.esDelivery && !this.nombreCliente.trim()) {
            this.errorPedido = 'Escribe tu nombre completo para enviar tu pedido Delivery.';
            setTimeout(() => document.getElementById('cli-nombre')?.focus(), 40);
            return;
        }
        if (!this.config?.pedidos_qr_activos) {
            this.errorPedido = 'En este momento los pedidos desde la carta digital están pausados.';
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
            const itemsClean: ItemSolicitudMesa[] = this.carrito.map(({ key: _, imagen: __, ...rest }) => ({
                ...rest,
                para_llevar: this.esDelivery ? true : rest.para_llevar
            }));
            const numeroMesaPayload = this.esDelivery ? '0' : this.mesaActual!.numero;
            const pisoPayload = this.esDelivery ? 'Delivery' : this.mesaActual!.piso;

            const res = await this.cartaService.crearSolicitudMesa({
                idmesa: this.mesaActual?.idmesa ?? null,
                numero_mesa: numeroMesaPayload,
                piso: pisoPayload,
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
                const mesaKey = this.esDelivery ? 'DELIVERY' : String(this.mesaActual!.numero);
                localStorage.setItem(LAST_SEND_TS_KEY, String(Date.now()));
                localStorage.setItem(
                    LAST_SOLICITUD_KEY,
                    JSON.stringify({ id: res.data.id, mesa: mesaKey, ts: Date.now() })
                );
            } catch {}

            this.solicitudActiva = res.data;
            this.carrito = [];
            this.comentarioPedido = '';
            this.mostrarCarrito = false;
            this.iniciarSeguimientoSolicitud(res.data.id!);
            this.mostrarToast(
                this.esDelivery
                    ? 'Pedido Delivery enviado. Te confirmaremos en segundos.'
                    : 'Pedido enviado. Tu mesero lo confirmará en segundos.',
                'ok'
            );
            this.enfocarTrackerSolicitud();
        } finally {
            this.enviandoPedido = false;
            this.cd.detectChanges();
        }
    }

    private async restaurarSolicitudReciente(): Promise<void> {
        if (!this.mesaActual && !this.esDelivery) return;
        try {
            const raw = localStorage.getItem(LAST_SOLICITUD_KEY);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            const mesaKeyEsperado = this.esDelivery ? 'DELIVERY' : String(this.mesaActual?.numero || '');
            if (!parsed?.id || String(parsed.mesa) !== mesaKeyEsperado) return;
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
