import { ChangeDetectorRef, Component, ElementRef, Input, ViewChild } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { HomeService } from '../../service/home.service';
import { CommonModule } from '@angular/common';
import { Mesa } from '../../../model/Mesa';
import { Pedido } from '../../../model/Pedido';
import { PedidoService } from '../../service/pedido.service';
import * as _ from 'lodash';
import { VoucherService } from '../../../services/voucher.service';
import { ImportsModule } from '../../imports';
import { AperturaService } from '../../service/apertura.service';
import { Products } from '../../../model/Products';
import { FormBuilder, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { NuevoPedido } from '../../../model/NuevoPedido';
import { concat, forkJoin, switchMap, timeout, Subscription, interval } from 'rxjs';
import { NuevoPedidodetalle } from '../../../model/NuevoPedidodetalle';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { jsPDF } from 'jspdf';
import * as QRCode from 'qrcode';
import { Popover } from 'primeng/popover';
import { ConfirmationService, MessageService } from 'primeng/api';
import { AuthService } from '../../../services/auth.service';
import { Router } from '@angular/router';
import { SupabaseService } from '../../../services/supabase.service';
import { EmpresaService, Empresa } from '../../service/empresa.service';
import { ImpresoraService } from '../../service/impresora.service';
import { CartaClienteService } from '../../service/carta-cliente.service';
import { PagoDigitalNotificacion, PagoDigitalService } from '../../service/pago-digital.service';
import { environment } from '../../../../environments/environment';
import { PlanoMesasComponent } from './plano-mesas/plano-mesas.component';
import { NotificacionesPagosComponent, PedidoAbiertoResumen } from './notificaciones-pagos/notificaciones-pagos.component';

@Component({
    selector: 'app-home',
    // Remove duplicate imports that are already in ImportsModule
    imports: [CommonModule, ImportsModule, FormsModule, PlanoMesasComponent, NotificacionesPagosComponent],
    providers: [MessageService, ConfirmationService],
    templateUrl: './home.component.html',
    styleUrl: './home.component.scss'
})
export class HomeComponent {
    empresaData: Empresa | null = null;
    products: Products[] = [];
    @ViewChild('motivoTextarea') motivoTextarea!: ElementRef;
    @ViewChild('multiselect', { static: true }) multiselect!: ElementRef;
    @Input() isLoading: boolean = false; // Para activar/desactivar el loader
    pedido_seleccionado: any;
    AperturaHoy: any;
    selectedToppings: { idtoppings: number; nombre: string }[] = [];
    isDropdownOpen = false;
    toppingDialogVisible = false;
    itemActivoTopping: any = null;
    itemActivoToppingIndex = -1;

    selectedMozo: any = null;
    private authSubscription: Subscription | undefined;
    private timeUpdateSubscription: Subscription | undefined;
    private autoSyncSubscription: Subscription | undefined;
    private pedidoWhatsAppSub: Subscription | undefined;
    private seleccionarEImprimirSub: Subscription | undefined;
    private solicitudQrAceptadaSub: Subscription | undefined;
    private pagosDigitalesSub: Subscription | undefined;
    pagosDigitalesPendientes: PagoDigitalNotificacion[] = [];
    pagosDigitalesVinculadosIds: number[] = [];
    private pedidosRealtimeChannel: any = null;
    private pedidosSyncInFlight: Promise<void> | null = null;
    private realtimeDebounceTimer: any = null;
    private realtimeRetryTimer: any = null;
    private readonly onVisibilityOrFocusSync = () => {
        if (typeof document === 'undefined' || document.visibilityState === 'visible') {
            this.programarSyncPedidos(120);
        }
    };

    @ViewChild('responsableTextarea') responsableTextarea!: ElementRef;
    multiselectToppings: any[] = [];
    nuevoToppingNombre: string = '';
    guardandoTopping: boolean = false;
    busquedaTopping: string = '';
    mostrarSugerenciasTopping: boolean = false;
    toppingsSugeridos: any[] = [];
    private sugerenciasToppingTimeout: any = null;
    discount: number = 0;
    switchValue: boolean = false;
    pedidosSeleccionados: any[] = [];
    isPanelVisible = true;
    mozos: any = [];
    mozosSeleccionadosApertura: any = [];

    mesas: Mesa[] = [];
    Pedidos: Pedido[] = [];
    estadomesa: any = {};
    Pedido_cobrar: Pedido = {
        idpedido: 0,
        delivery: 0,
        yape: 0,
        efectivo: 0,
        visa: 0,
        plin: 0,
        idproducto: 0,
        lugarpedido: undefined,
        pedido_estado: undefined,
        nombre: undefined,
        categoria: '',
        cantidad: 0,
        descripcion: '',
        estado: false,
        lugar: '',
        precioU: 0,
        total: 0,
        total_pedidos: 0,
        mesa: '',
        descuento: 0,
        comentario: ''
    };
    NuevoPedido: NuevoPedido = {
        idpedido: 0,
        lugarpedido: undefined,
        pedido_estado: undefined,
        nombre: undefined,
        cantidad: 0,
        descripcion: '',
        estado: false,
        lugar: '',
        preciounitario: 0,
        total: 0,
        descuento: 0,
        comentario: '',
        pedidodetalle: [
            {
                idpedido: 0,
                idproducto: 0,
                nombre: '',
                cantidad: 1,
                preciounitario: 0,
                total: 0,
                pedido_estado: undefined,
                lugarpedido: '0',
                idtoppings: [],
                id_created_at: undefined,
                idpedidodetalle: 0
            }
        ],
        visa: 0,
        yape: 0,
        plin: 0,
        efectivo: 0
    };

    calculator_Dialog: boolean = false;
    displayModalCalculator = false;

    mesaSeleccionada: Mesa | null = null;
    pedido_mesa_status: boolean = false;
    isOrderViewActive: boolean = false;
    isKeypadCollapsed: boolean = true;
    mobileActiveTab: 'platos' | 'pedido' = 'platos';
    activeTabIndex: number = 0;
    highlightToolbar: boolean = false;
    isDeliveryCollapsed: boolean = false;
    rightSidebarTab: 'pagos' | 'delivery' = 'pagos';

    // Catálogo en memoria y accesos rápidos de 1 toque (ordenados por ventas reales)
    catalogoPlatos: any[] = [];
    platosMasPedidos: any[] = [];
    platoTaper: any | null = null;
    frecuenciaPlatos: Record<number, number> = {};
    categoriaFiltroActiva: 'top' | 'todos' | number = 'top';
    cargandoCatalogo: boolean = false;
    ultimoPlatoAgregadoId: number | null = null;
    private feedbackPlatoTimeout: any = null;

    readonly categoriasAccesoRapidoBase: Array<{ id: 'top' | 'todos' | number; label: string; icono: string }> = [
        { id: 'top', label: 'Más Pedidos', icono: 'pi pi-bolt' },
        { id: 'todos', label: 'Todos', icono: 'pi pi-th-large' },
        { id: 1, label: 'Dúos', icono: 'pi pi-star' },
        { id: 3, label: 'Tríos', icono: 'pi pi-sparkles' },
        { id: 2, label: 'Personales', icono: 'pi pi-user' },
        { id: 4, label: 'Piqueos', icono: 'pi pi-compass' },
        { id: 5, label: 'Bebidas', icono: 'pi pi-shop' },
        { id: 7, label: 'Porciones', icono: 'pi pi-circle' },
        { id: 8, label: 'Promociones', icono: 'pi pi-tags' },
        { id: 6, label: 'Otros', icono: 'pi pi-ellipsis-h' }
    ];
    categoriasAccesoRapido: Array<{ id: 'top' | 'todos' | number; label: string; icono: string }> = [...this.categoriasAccesoRapidoBase];

    // Ranking semilla real obtenido del historial de ventas del restaurante
    private readonly RANKING_SEMILLA_VENTAS: Record<number, number> = {
        85: 135, // Taper
        3: 102,  // Arroz con Marisco Duo (#52)
        74: 98,  // Chicha Morada, Jora Jarra (#70)
        8: 78,   // Arroz con Mariscos Trio (#60)
        78: 52,  // Gaseosa 1/2 Litro (#65)
        13: 46,  // Ceviche Clasico (#14)
        65: 44,  // Chilcano de Pescado (#12)
        79: 41,  // Gaseosa 1 Litro (#66)
        104: 40, // Chaufa Trio Ceviche Chicharron (#61)
        2: 31,   // Chicharron de Pescado Duo (#55)
        4: 29,   // Chaufa de Marisco Duo (#53)
        82: 27,  // Pilsen (#76)
        23: 26,  // Chicharron de Pescado (#26)
        14: 24,  // Ceviche Mixto (#16)
        70: 24,  // Leche Tigre + Chicharron Pota (#57)
        1: 21,   // Chicharron De Pota Duo (#56)
        28: 21,  // Jalea Mixta (#23)
        87: 20,  // Chaufa Pescado Menu (#1)
        10: 20,  // Trio Mixto (#62)
        86: 19,  // Botella de Agua (#75)
        61: 19,  // Leche de Tigre a lo Macho (#7)
        7: 19,   // Causa Trio Arroz Marisco (#63)
        5: 18,   // Chaufa de Pescado Duo (#54)
        71: 18,  // Causa Langostino + Ceviche (#58)
        80: 18   // Gaseosa 1 1/2 Litro (#67)
    };

    numeroPlato: number | null = null;
    comentarios: string = '';
    tipomodal: any = 'Registrar';
    Cobrar_Dialog: boolean = false;
    showComprobanteMenu: boolean = false;
    PDF_Dialog: boolean = false;
    pdfModalHeader: string = 'Imprimir Comprobante';
    pdfUrl: SafeResourceUrl | null = null;
    CocinaPdf_Dialog: boolean = false;
    eliminarPedidoDialog: boolean = false;
    motivo: any;
    responsable: any;
    imprimirPedidoDialog: boolean = false;
    estadopedido: number = 0;
    buscarPlato: any = '';
    mozoDialog: boolean = false;

    // Voucher QR properties
    voucherDialog: boolean = false;
    qrDialog: boolean = false;
    voucherForm: FormGroup; //
    isGeneratingVoucher: boolean = false;
    generatedVoucher: any = null;
    qrCodeSvg: string = '';

    // Move table properties
    moveTableDialog: boolean = false;
    targetMesa: Mesa | null = null;
    availableMesas: Mesa[] = [];

    // Caja status properties
    cajaAbierta: boolean = false;
    verificandoCaja: boolean = true;

    // Comprobante (Boleta / Factura)
    comprobanteDialog: boolean = false;
    tipoComprobante: '01' | '03' = '03';
    entornoSunat: 'produccion' | 'beta' = 'produccion';
    formatoComprobante: 'ticket' | 'a4' = 'ticket';
    archivosComprobante: { pdf?: string; pdf_ticket?: string; pdf_a4?: string; xml?: string; cdr?: string } | null = null;
    documentoBusqueda: string = '';
    buscandoCliente: boolean = false;
    clienteEncontrado: any = null;
    mostrarFormNuevoCliente: boolean = false;
    nuevoCliente = { tipo_doc: '1', num_doc: '', razon_social: '', direccion: '', celular: '' };
    emitiendo: boolean = false;
    Comprobante_PDF_Dialog: boolean = false;
    historialComprobantesDialog: boolean = false;
    listaComprobantesSunat: any[] = [];
    cargandoHistorialSunat: boolean = false;
    anulandoComprobanteId: number | null = null;
    whatsappNumero: string = '';
    whatsappDialog: boolean = false;
    whatsappComprobanteActual: {
        numero: string;
        tipo: string;
        cliente: string;
        total: number | string;
        pdfUrl?: string;
        pdfA4Url?: string;
        xmlUrl?: string;
    } | null = null;

    async verificarCajaAbierta(): Promise<void> {
        return new Promise((resolve) => {
            this.aperturaService.ListarAperturaHoy().subscribe((response) => {
                if (response.success && response.data && response.data.length > 0) {
                    this.AperturaHoy = response.data;
                    // Check if caja is open (estado === 1 or estado === 2)
                    this.cajaAbierta = response.data[0].estado == 1 || response.data[0].estado == 2;
                    this.verificandoCaja = false;
                } else {
                    this.cajaAbierta = false;
                    this.verificandoCaja = false;
                }
                resolve();
            });
        });
    }

    irAApertura(): void {
        this.router.navigate(['/apertura']);
    }

    constructor(
        private confirmationService: ConfirmationService,
        private homeService: HomeService,
        private PedidoService: PedidoService,
        private messageService: MessageService,
        private cd: ChangeDetectorRef,
        private sanitizer: DomSanitizer,
        private fb: FormBuilder,
        private voucherService: VoucherService,
        private authService: AuthService,
        public router: Router,
        private aperturaService: AperturaService,
        private http: HttpClient,
        private supabaseService: SupabaseService,
        private empresaService: EmpresaService,
        private impresoraService: ImpresoraService,
        private cartaClienteService: CartaClienteService,
        private pagoDigitalService: PagoDigitalService
    ) {
        this.voucherForm = this.fb.group({
            descripcion: ['Vale de delivery'],
            diasVencimiento: [30, [Validators.required, Validators.min(1), Validators.max(365)]]
        });
    }

    async cargarDatosEmpresa(): Promise<Empresa | null> {
        if (this.empresaData && this.empresaData.ruc) {
            return this.empresaData;
        }
        try {
            const res = await this.empresaService.getAll();
            if (res.data && res.data.length > 0) {
                this.empresaData = res.data[0];
                if (this.empresaData) {
                    if (this.empresaData.nombre_empresa) {
                        localStorage.setItem('nombre_empresa', this.empresaData.nombre_empresa);
                    }
                    if (this.empresaData.ruc) {
                        localStorage.setItem('empresa_ruc', this.empresaData.ruc);
                    }
                    if (this.empresaData.direccion) {
                        localStorage.setItem('empresa_direccion', this.empresaData.direccion);
                    }
                    if (this.empresaData.celular) {
                        localStorage.setItem('empresa_celular', this.empresaData.celular);
                    }
                    if (this.empresaData.imagen) {
                        localStorage.setItem('logo', this.empresaData.imagen);
                    }
                }
                return this.empresaData;
            }
        } catch (err) {
            console.error('Error al cargar datos de la empresa:', err);
        }
        return null;
    }

    async ngOnInit(): Promise<void> {
        this.cargarDatosEmpresa();
        // 👇 inicializamos en el constructor
        // LoaderComponent.isLoading = true; // Set loading state to true

        // Verificar autenticación al inicializar el componente
        this.checkAuthentication();

        // Subscribe to authentication state changes
        this.authSubscription = this.authService.isAuthenticated$.subscribe((authenticated: boolean) => {
            if (!authenticated) {
                this.router.navigate(['/auth/login']);
            }
        });
        // perdiendo una rama por yordy
        this.loadMozos().then(() => {
            setTimeout(() => {
                if (this.authService.isAuthenticated()) {
                    this.verificarCajaAbierta().then(() => {
                        if (this.cajaAbierta) {
                            this.cargarMesas();
                            this.ListarToppings();
                            this.cargarCatalogoYPopulares();
                            var Trabajadores_Array = this.AperturaHoy[0].trabajadores.split(',').map((id: string) => parseInt(id.trim()));
                            // Filter mozos to only include those in Trabajadores_Array
                            if (this.mozos && this.mozos.length > 0) {
                                this.mozosSeleccionadosApertura = this.mozos.filter((mozo: any) => {
                                    return Trabajadores_Array.includes(mozo.idpersona);
                                });
                            }
                        }
                    });
                }
            }, 1000);
            // Only proceed with initialization if user is authenticated
        });

        // Setup timer to actively update elapsed times
        this.timeUpdateSubscription = interval(30000).subscribe(() => {
            // Force change detection every 30 seconds to update the active order timers
            this.cd.detectChanges();
        });

        // Respaldo automático cada 5s por si el WebSocket se suspende entre dispositivos (celulares/2do piso)
        this.autoSyncSubscription = interval(5000).subscribe(() => {
            if (this.cajaAbierta && (typeof document === 'undefined' || document.visibilityState === 'visible')) {
                this.sincronizarPedidosSilencioso();
            }
        });

        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', this.onVisibilityOrFocusSync);
        }
        if (typeof window !== 'undefined') {
            window.addEventListener('focus', this.onVisibilityOrFocusSync);
            window.addEventListener('online', this.onVisibilityOrFocusSync);
        }

        // Escuchar nuevo pedido de WhatsApp para actualizar la lista de pedidos en tiempo real
        this.pedidoWhatsAppSub = this.PedidoService.nuevoPedidoWhatsApp$.subscribe(async (nuevoPedido) => {
            console.log('Notificación de nuevo pedido WhatsApp recibida en Home:', nuevoPedido);
            await this.ListarPedidos();
            this.cd.detectChanges();
        });

        // Escuchar acción de atender pedido e imprimir comanda desde el modal de alerta WhatsApp
        this.seleccionarEImprimirSub = this.PedidoService.seleccionarEImprimir$.subscribe(async (pedido) => {
            if (!pedido) return;
            console.log('Atendiendo pedido WhatsApp desde alerta:', pedido);
            // 1. Refrescar lista de pedidos para asegurar que esté en memoria
            await this.ListarPedidos();
            // 2. Si es pedido de delivery (mesa 0), desplegar barra de delivery
            if (String(pedido.mesa) === '0') {
                this.isDeliveryCollapsed = false;
            }
            // 3. Autoseleccionar la mesa / pedido
            this.irAMesaDePedido(pedido);
            this.cd.detectChanges();
            // 4. Disparar generación e impresión del ticket de cocina
            setTimeout(() => {
                this.generateCocinaPDFCard(pedido);
                this.cd.detectChanges();
            }, 350);
        });

        // Escuchar pedidos aceptados desde la Carta QR de mesas
        this.solicitudQrAceptadaSub = this.cartaClienteService.solicitudAceptada$.subscribe(async ({ solicitud, idpedido }) => {
            await this.ListarPedidos(true);
            this.messageService.add({
                severity: 'success',
                summary: `Mesa ${solicitud.numero_mesa} confirmada`,
                detail: `Pedido QR #${idpedido || ''} registrado correctamente.`,
                life: 3500
            });
            this.cd.detectChanges();
        });

        // Iniciar sincronización en tiempo real para todos los pedidos de salón y delivery
        this.iniciarRealtimePedidos();

        // Sincronizar pagos digitales entrantes (Interbank Negocios / Yape / Plin) en Mesas y Cobrar Pedido
        this.pagosDigitalesSub = this.pagoDigitalService.pagosPendientes$.subscribe((lista) => {
            this.pagosDigitalesPendientes = lista;
            if (this.pagosDigitalesVinculadosIds.length > 0) {
                const pendientesSet = new Set(lista.map((p) => p.id));
                const filtrados = this.pagosDigitalesVinculadosIds.filter((id) => pendientesSet.has(id));
                if (filtrados.length !== this.pagosDigitalesVinculadosIds.length) {
                    this.pagosDigitalesVinculadosIds = filtrados;
                    this.recalcularMontosPagosDigitales();
                }
            }
            this.cd.detectChanges();
        });

        try {
            const savedTab = localStorage.getItem('right_sidebar_tab');
            if (savedTab === 'pagos' || savedTab === 'delivery') {
                this.rightSidebarTab = savedTab;
            }
            const savedCollapsed = localStorage.getItem('right_sidebar_collapsed');
            if (savedCollapsed !== null) {
                this.isDeliveryCollapsed = savedCollapsed === 'true';
            }
        } catch {}
    }

    setRightSidebarTab(tab: 'pagos' | 'delivery'): void {
        this.rightSidebarTab = tab;
        try {
            localStorage.setItem('right_sidebar_tab', tab);
        } catch {}
    }

    ngOnDestroy(): void {
        if (this.authSubscription) {
            this.authSubscription.unsubscribe();
        }
        if (this.timeUpdateSubscription) {
            this.timeUpdateSubscription.unsubscribe();
        }
        if (this.autoSyncSubscription) {
            this.autoSyncSubscription.unsubscribe();
        }
        if (this.realtimeDebounceTimer) {
            clearTimeout(this.realtimeDebounceTimer);
        }
        if (this.realtimeRetryTimer) {
            clearTimeout(this.realtimeRetryTimer);
        }
        if (typeof document !== 'undefined') {
            document.removeEventListener('visibilitychange', this.onVisibilityOrFocusSync);
        }
        if (typeof window !== 'undefined') {
            window.removeEventListener('focus', this.onVisibilityOrFocusSync);
            window.removeEventListener('online', this.onVisibilityOrFocusSync);
        }
        if (this.pedidoWhatsAppSub) {
            this.pedidoWhatsAppSub.unsubscribe();
        }
        if (this.seleccionarEImprimirSub) {
            this.seleccionarEImprimirSub.unsubscribe();
        }
        if (this.solicitudQrAceptadaSub) {
            this.solicitudQrAceptadaSub.unsubscribe();
        }
        if (this.pagosDigitalesSub) {
            this.pagosDigitalesSub.unsubscribe();
        }
        if (this.pedidosRealtimeChannel) {
            try {
                this.supabaseService.client.removeChannel(this.pedidosRealtimeChannel);
            } catch {}
        }
    }

    private programarSyncPedidos(delayMs: number = 150): void {
        if (!this.cajaAbierta) return;
        if (this.realtimeDebounceTimer) {
            clearTimeout(this.realtimeDebounceTimer);
        }
        this.realtimeDebounceTimer = setTimeout(() => {
            this.realtimeDebounceTimer = null;
            this.sincronizarPedidosSilencioso();
        }, delayMs);
    }

    private async sincronizarPedidosSilencioso(): Promise<void> {
        if (!this.cajaAbierta) return;
        await this.ListarPedidos(true);
    }

    private notificarCambioPedidosGlobal(mesa?: any): void {
        if (!this.pedidosRealtimeChannel) return;
        try {
            this.pedidosRealtimeChannel.send({
                type: 'broadcast',
                event: 'pedido-sync',
                payload: { mesa: mesa ?? null, ts: Date.now() }
            });
        } catch {
            // ignore broadcast errors
        }
    }

    private iniciarRealtimePedidos(): void {
        if (this.pedidosRealtimeChannel) {
            try {
                this.supabaseService.client.removeChannel(this.pedidosRealtimeChannel);
            } catch {}
            this.pedidosRealtimeChannel = null;
        }
        try {
            this.pedidosRealtimeChannel = this.supabaseService.client
                .channel('realtime-pedidos-home-global', {
                    config: { broadcast: { self: false } }
                })
                .on(
                    'postgres_changes',
                    { event: '*', schema: 'public', table: 'pedido' },
                    () => {
                        this.programarSyncPedidos(150);
                    }
                )
                .on(
                    'postgres_changes',
                    { event: '*', schema: 'public', table: 'pedidodetalle' },
                    () => {
                        this.programarSyncPedidos(250);
                    }
                )
                .on(
                    'broadcast',
                    { event: 'pedido-sync' },
                    () => {
                        this.programarSyncPedidos(100);
                    }
                )
                .subscribe((status: string) => {
                    if ((status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') && !this.realtimeRetryTimer) {
                        this.realtimeRetryTimer = setTimeout(() => {
                            this.realtimeRetryTimer = null;
                            this.iniciarRealtimePedidos();
                        }, 4000);
                    }
                });
        } catch (err) {
            console.error('Error suscribiendo realtime de pedidos:', err);
        }
    }

    private checkAuthentication(): void {
        if (!this.authService.isAuthenticated()) {
            // Use setTimeout to ensure navigation happens after the component is fully initialized
            setTimeout(() => {
                this.router.navigate(['/auth/login']);
            }, 0);
        }
    }

    selectMozo(mozo: any) {
        this.selectedMozo = mozo;
        this.mozoDialog = false;
        this.isOrderViewActive = true;
        this.BuscarPlatoSearchText('');
    }
    cancelMozoSelection() {
        this.mozoDialog = false;
    }

    async loadMozos() {
        try {
            this.PedidoService.loadMozos().subscribe(
                (response) => {
                    if (response.success) {
                        if (response.data) {
                            this.mozos = response.data || [];
                            this.cd.detectChanges(); // Forzar detección de cambios
                        } else {
                            this.messageService.add({ severity: 'warn', summary: 'Error', detail: 'No contiene informaciòn la consulta BuscarPlatoSearch' });
                        }
                    } else {
                        alert('Hubo un problema al conectar con el servidor');
                    }
                },
                (error) => {
                    console.error('Error al intentar consultar', error);
                    alert('Hubo un problema al conectar con el servidor');
                }
            );
        } catch (error) {
            console.error('Error loading mozos:', error);
            this.messageService.add({
                severity: 'error',
                summary: 'Error',
                detail: 'Error al cargar lista de mozos'
            });
        }
    }

    setNumbersSelectDashboard(value: number | 'clear') {
        if (value === 'clear') {
            this.numeroPlato = null;
        } else {
            this.numeroPlato = Number(`${this.numeroPlato ?? ''}${value}`);
        }
    }

    getTotal(campo: string, value: number): number {
        if (this.NuevoPedido[campo as keyof NuevoPedido] !== undefined) {
            (this.NuevoPedido as any)[campo] = value;
        }
        return this.NuevoPedido[campo as keyof NuevoPedido] || 0;
    }

    hideDialog() {
        this.Cobrar_Dialog = false;
        this.pagosDigitalesVinculadosIds = [];
    }

    CobrarPedido(NuevoPedido: any) {
        const total_ingresado = Number(this.Pedido_cobrar.yape || 0) + Number(this.Pedido_cobrar.visa || 0) + Number(this.Pedido_cobrar.plin || 0) + Number(this.Pedido_cobrar.efectivo || 0);
        this.Pedido_cobrar.idpedido = NuevoPedido.idpedido;
        const pagosVinculados = [...this.pagosDigitalesVinculadosIds];
        const mesaNumeroCobro = String(this.mesaSeleccionada?.numero ?? NuevoPedido.mesa ?? '');
        const pedidoIdCobro = Number(this.Pedido_cobrar.idpedido || 0);

        if (total_ingresado == NuevoPedido.total) {
            this.PedidoService.CobrarPedido(this.Pedido_cobrar).subscribe((response) => {
                if (pagosVinculados.length > 0 && pedidoIdCobro > 0) {
                    const usuarioActual = this.authService.getCurrentUser()?.nombre || 'Caja';
                    this.pagoDigitalService.asignarPagosAPedido(pagosVinculados, pedidoIdCobro, mesaNumeroCobro, usuarioActual);
                }
                this.pagosDigitalesVinculadosIds = [];
                this.notificarCambioPedidosGlobal(NuevoPedido.mesa);
                this.LimpiarNuevoPedido();
                this.cargarMesas();
                this.Cobrar_Dialog = false;
                this.mesaSeleccionada = null;
                this.messageService.add({
                    severity: 'success',
                    summary: 'Successful',
                    detail: 'Se ha cobrado correctamente el pedido',
                    life: 3000
                });
            });
        } else {
            this.messageService.add({
                severity: 'error',
                summary: 'Aviso importante',
                detail: 'No coincide los montos al cobrar con el total',
                life: 3000
            });
        }
    }

    CobrarDialog(mesa: Mesa, NuevoPedido: NuevoPedido): void {
        var total = 0;

        this.pagosDigitalesVinculadosIds = [];
        this.pagoDigitalService.cargarPagosHoy(false);
        this.Cobrar_Dialog = true;
        if (mesa.numero == '0') {
            var status_array = this.Pedidos.filter((p) => p.idpedido === NuevoPedido.idpedido);
        } else {
            var status_array = this.Pedidos.filter((p) => String(p.mesa).trim() === String(mesa.numero).trim() && ((p as any).estado == 1 || p.estado === true));
            this.mesaSeleccionada = mesa;
        }
        if (status_array.length > 0) {
            this.NuevoPedido = this.getPedidoClick(status_array);
            var pedidos: NuevoPedido[] = [this.NuevoPedido];
            pedidos.forEach((element: any) => {
                element.pedidodetalle.forEach((element2: any) => {
                    total += element2.cantidad * element2.preciounitario;
                });
            });
        }

        this.Pedido_cobrar = {
            idpedido: this.NuevoPedido.idpedido,
            delivery: 1,
            yape: this.NuevoPedido.yape,
            efectivo: this.NuevoPedido.efectivo,
            visa: this.NuevoPedido.visa,
            plin: this.NuevoPedido.plin,
            idproducto: 0,
            lugarpedido: undefined,
            pedido_estado: undefined,
            nombre: undefined,
            categoria: '',
            cantidad: 0,
            descripcion: '',
            estado: false,
            lugar: '',
            precioU: 0,
            total: total,
            total_pedidos: 0,
            mesa: '',
            descuento: 0,
            comentario: ''
        };
    }

    ListarPedidoNumeroCalculadora() {
        if (this.numeroPlato === null || this.numeroPlato === undefined) return;
        const codigo = String(this.numeroPlato).trim();
        if (!codigo) return;

        // 1. Búsqueda instantánea en memoria (0ms)
        if (this.catalogoPlatos.length > 0) {
            const match = this.catalogoPlatos.find((p) => String(p.numero_carta) === codigo);
            if (match) {
                this.numeroPlato = null;
                this.agregarProducto(match, true);
                return;
            }
            this.messageService.add({
                severity: 'warn',
                summary: 'Código no encontrado',
                detail: `No existe ningún plato activo con código de carta #${codigo}.`,
                life: 2500
            });
            return;
        }

        // 2. Respaldo en red si aún no cargó el catálogo
        this.PedidoService.BuscarPlatoSearch(this.numeroPlato, 'numero_carta').subscribe(
            (response) => {
                if (response.success) {
                    if (response.data && response.data.length > 0) {
                        this.numeroPlato = null;
                        this.agregarProducto(response.data[0], true);
                    } else {
                        this.messageService.add({
                            severity: 'warn',
                            summary: 'Código no encontrado',
                            detail: `No existe ningún plato activo con código #${codigo}.`,
                            life: 2500
                        });
                    }
                }
            },
            (error) => {
                console.error('Error al intentar consultar', error);
            }
        );
    }
    cargarToppingsSeleccionados(pedidosdetalle: NuevoPedidodetalle) {
        const detalle = this.NuevoPedido.pedidodetalle.find((d) => d.idpedidodetalle === pedidosdetalle.idpedidodetalle);

        if (detalle && Array.isArray(detalle.idtoppings)) {
            var toppings = (detalle.idtoppings as { idtoppings: number; nombre: string }[]).map((topping) => ({
                idtoppings: topping.idtoppings,
                nombre: topping.nombre
            }));
            this.selectedToppings = [...toppings];
        } else {
            this.selectedToppings = [];
        }
    }

    /** Abre el dialog global de toppings para el item específico */
    abrirToppingPanel(pedidosdetalle: NuevoPedidodetalle, event: Event) {
        event.stopPropagation();
        this.itemActivoTopping = pedidosdetalle;

        // Siempre usar referencia de objeto para encontrar el índice exacto
        this.itemActivoToppingIndex = this.NuevoPedido.pedidodetalle.findIndex((d) => d === pedidosdetalle);

        // Leer toppings directamente del objeto pasado (evita bug con find por idpedidodetalle=0)
        if (pedidosdetalle.idtoppings && Array.isArray(pedidosdetalle.idtoppings)) {
            this.selectedToppings = (pedidosdetalle.idtoppings as { idtoppings: number; nombre: string }[]).filter((t) => t && t.idtoppings && t.idtoppings > 0).map((t) => ({ idtoppings: t.idtoppings, nombre: t.nombre }));
        } else {
            this.selectedToppings = [];
        }

        this.busquedaTopping = '';
        this.mostrarSugerenciasTopping = false;
        this.toppingsSugeridos = this.multiselectToppings.slice(0, 15);
        this.toppingDialogVisible = true;
    }

    /** Toggle individual de un topping en el panel */
    toggleTopping(topping: { idtoppings: number; nombre: string }) {
        // Guard: ignorar toppings sin id válido
        if (!topping || !topping.idtoppings || topping.idtoppings <= 0) return;

        const existe = this.selectedToppings.some((t) => t.idtoppings === topping.idtoppings);
        if (existe) {
            this.selectedToppings = this.selectedToppings.filter((t) => t.idtoppings !== topping.idtoppings);
        } else {
            this.selectedToppings = [...this.selectedToppings, { idtoppings: topping.idtoppings, nombre: topping.nombre }];
        }
    }

    /** Verifica si un topping está seleccionado — con guard para idtoppings inválido */
    isToppingSelected(topping: { idtoppings: number; nombre: string }): boolean {
        if (!topping || !topping.idtoppings || topping.idtoppings <= 0) return false;
        return this.selectedToppings.some((t) => t.idtoppings === topping.idtoppings);
    }

    /** Métodos para el selector con autocompletado de personalización / toppings */
    onInputBusquedaTopping(): void {
        const query = (this.busquedaTopping || '').trim().toLowerCase();
        if (this.sugerenciasToppingTimeout) clearTimeout(this.sugerenciasToppingTimeout);

        if (!query) {
            this.toppingsSugeridos = this.multiselectToppings.slice(0, 15);
        } else {
            this.toppingsSugeridos = this.multiselectToppings.filter((t: any) => t.nombre && t.nombre.toLowerCase().includes(query)).slice(0, 15);
        }
        this.mostrarSugerenciasTopping = true;
    }

    onFocusBusquedaTopping(): void {
        this.onInputBusquedaTopping();
    }

    onBlurBusquedaTopping(): void {
        this.sugerenciasToppingTimeout = setTimeout(() => {
            this.mostrarSugerenciasTopping = false;
        }, 220);
    }

    existeCoincidenciaExactaTopping(): boolean {
        const query = (this.busquedaTopping || '').trim().toLowerCase();
        if (!query) return false;
        return this.multiselectToppings.some((t: any) => t.nombre && t.nombre.trim().toLowerCase() === query);
    }

    seleccionarToppingSugerido(t: any): void {
        this.toggleTopping(t);
        this.busquedaTopping = '';
        this.mostrarSugerenciasTopping = false;
    }

    procesarEnterEnBusquedaTopping(): void {
        const query = (this.busquedaTopping || '').trim();
        if (!query) return;

        const matchExacto = this.multiselectToppings.find((t: any) => t.nombre && t.nombre.trim().toLowerCase() === query.toLowerCase());

        if (matchExacto) {
            if (!this.isToppingSelected(matchExacto)) {
                this.toggleTopping(matchExacto);
            }
            this.busquedaTopping = '';
            this.mostrarSugerenciasTopping = false;
            return;
        }

        // Si no existe, crear y agregar directamente
        this.crearYAgregarTopping(query);
    }

    crearYAgregarTopping(nombreTopping?: string): void {
        const nombre = (nombreTopping || this.busquedaTopping || '').trim();
        if (!nombre) return;

        const match = this.multiselectToppings.find((t: any) => t.nombre && t.nombre.trim().toLowerCase() === nombre.toLowerCase());

        if (match) {
            if (!this.isToppingSelected(match)) {
                this.toggleTopping(match);
            }
            this.busquedaTopping = '';
            this.mostrarSugerenciasTopping = false;
            return;
        }

        this.guardandoTopping = true;
        this.PedidoService.InsertarTopping(nombre).subscribe({
            next: (response) => {
                this.guardandoTopping = false;
                if (response.success && response.data) {
                    this.multiselectToppings = [...this.multiselectToppings, response.data].sort((a: any, b: any) => a.nombre.localeCompare(b.nombre));
                    this.selectedToppings = [...this.selectedToppings, { idtoppings: response.data.idtoppings, nombre: response.data.nombre }];
                    this.busquedaTopping = '';
                    this.mostrarSugerenciasTopping = false;
                    this.messageService.add({ severity: 'success', summary: 'Personalización creada', detail: `"${nombre}" fue agregada y seleccionada.`, life: 2500 });
                } else {
                    this.messageService.add({ severity: 'error', summary: 'Error', detail: 'No se pudo agregar la personalización.', life: 3000 });
                }
            },
            error: () => {
                this.guardandoTopping = false;
                this.messageService.add({ severity: 'error', summary: 'Error', detail: 'Error al conectar con la base de datos.', life: 3000 });
            }
        });
    }

    removerToppingSeleccionado(t: any): void {
        this.selectedToppings = this.selectedToppings.filter((item) => item.idtoppings !== t.idtoppings);
    }

    /** Guarda los toppings del item activo y cierra el dialog */
    guardarToppingDesdeDialog() {
        const idx = this.itemActivoToppingIndex;
        if (idx >= 0 && idx < this.NuevoPedido.pedidodetalle.length) {
            this.NuevoPedido.pedidodetalle[idx].idtoppings = [...this.selectedToppings];
        }
        this.toppingDialogVisible = false;
        this.itemActivoTopping = null;
        this.itemActivoToppingIndex = -1;
        this.selectedToppings = [];
        this.busquedaTopping = '';
        this.mostrarSugerenciasTopping = false;
    }

    /** Crea un nuevo topping en la BD, lo agrega a la lista y lo selecciona (compatible hacia atrás) */
    agregarNuevoTopping() {
        this.crearYAgregarTopping(this.nuevoToppingNombre);
        this.nuevoToppingNombre = '';
    }

    agregarToppingsPedido(pedidosdetalle: NuevoPedidodetalle, op: Popover, index: number) {
        debugger;
        if (pedidosdetalle.idpedidodetalle != 0) {
            var detalleIndex = this.NuevoPedido.pedidodetalle.findIndex((d) => d.idpedidodetalle === pedidosdetalle.idpedidodetalle);
        } else {
            var detalleIndex = this.NuevoPedido.pedidodetalle[index] ? index : -1; // Buscar el índice del detalle en el array
        }

        if (this.selectedToppings.length > 0) {
            if (detalleIndex === -1) {
                // Si no existe, crear nuevo detalle
                const nuevoDetalle: NuevoPedidodetalle = {
                    idpedido: pedidosdetalle.idpedido,
                    idproducto: pedidosdetalle.idproducto,
                    nombre: pedidosdetalle.nombre,
                    cantidad: pedidosdetalle.cantidad,
                    preciounitario: pedidosdetalle.preciounitario,
                    total: pedidosdetalle.total,
                    pedido_estado: pedidosdetalle.pedido_estado,
                    lugarpedido: pedidosdetalle.lugarpedido,
                    idtoppings: [{ idtoppings: 0, nombre: '' }],
                    id_created_at: pedidosdetalle.id_created_at,
                    idpedidodetalle: 0
                };
                this.NuevoPedido.pedidodetalle.push(nuevoDetalle);
                detalleIndex = this.NuevoPedido.pedidodetalle.length - 1;
            }

            // Asegurar que idtoppings existe y es array
            if (!this.NuevoPedido.pedidodetalle[detalleIndex].idtoppings) {
                this.NuevoPedido.pedidodetalle[detalleIndex].idtoppings = [];
            }

            // Asignar los toppings (reemplazar existentes)
            this.NuevoPedido.pedidodetalle[detalleIndex].idtoppings = [...this.selectedToppings];

            this.selectedToppings = [];
            this.isDropdownOpen = false;
        } else {
            if (typeof detalleIndex === 'number' && detalleIndex >= 0) {
                this.NuevoPedido.pedidodetalle[detalleIndex].idtoppings = [];
            }
        }
        op.hide();
    }
    ListarToppings() {
        this.PedidoService.ListarToppings().subscribe(
            (response) => {
                if (response.success) {
                    if (response.data) {
                        this.multiselectToppings = response.data;
                        this.cd.detectChanges(); // Forzar detección de cambios
                    } else {
                        this.messageService.add({ severity: 'warn', summary: 'Error', detail: 'No contiene informaciòn la consulta BuscarPlatoSearch' });
                    }
                } else {
                    alert('Hubo un problema al conectar con el servidor');
                }
            },
            (error) => {
                console.error('Error al intentar consultar', error);
                alert('Hubo un problema al conectar con el servidor');
            }
        );
    }
    async cargarCatalogoYPopulares(forceRefresh: boolean = false): Promise<void> {
        const CACHE_KEY = 'willy_catalogo_rapido_v2';

        if (!forceRefresh && this.catalogoPlatos.length === 0) {
            try {
                const raw = localStorage.getItem(CACHE_KEY);
                if (raw) {
                    const cached = JSON.parse(raw);
                    if (Array.isArray(cached?.productos) && cached.productos.length > 0) {
                        this.frecuenciaPlatos = cached.frecuencia || {};
                        this.procesarCatalogoPlatos(cached.productos);
                    }
                }
            } catch {}
        }

        if (this.cargandoCatalogo) return;
        this.cargandoCatalogo = true;

        try {
            const [prodRes, frecReal] = await Promise.all([
                this.supabaseService.getProductos(),
                this.supabaseService.getFrecuenciaProductos(1500)
            ]);

            if (prodRes.success && Array.isArray(prodRes.data)) {
                const tieneHistorial = Object.keys(frecReal).length > 0;
                this.frecuenciaPlatos = tieneHistorial ? frecReal : { ...this.RANKING_SEMILLA_VENTAS };
                this.procesarCatalogoPlatos(prodRes.data);

                try {
                    localStorage.setItem(
                        CACHE_KEY,
                        JSON.stringify({
                            productos: prodRes.data,
                            frecuencia: this.frecuenciaPlatos,
                            updatedAt: Date.now()
                        })
                    );
                } catch {}
            }
        } catch (err) {
            console.warn('Error cargando catálogo rápido de platos:', err);
        } finally {
            this.cargandoCatalogo = false;
            this.cd.detectChanges();
        }
    }

    private getScorePopularidad(idproducto: number): number {
        const real = this.frecuenciaPlatos[idproducto] || 0;
        const semilla = this.RANKING_SEMILLA_VENTAS[idproducto] || 0;
        return real > 0 ? real * 10 + semilla * 0.1 : semilla;
    }

    private procesarCatalogoPlatos(lista: any[]): void {
        const ordenados = [...lista].sort((a, b) => {
            const diff = this.getScorePopularidad(Number(b.idproducto)) - this.getScorePopularidad(Number(a.idproducto));
            if (diff !== 0) return diff;
            return String(a.nombre || '').localeCompare(String(b.nombre || ''));
        });

        this.catalogoPlatos = ordenados;
        this.platoTaper =
            ordenados.find(
                (p) =>
                    Number(p.idproducto) === 85 ||
                    String(p.nombre || '').trim().toLowerCase() === 'taper'
            ) || null;

        this.platosMasPedidos = ordenados
            .filter((p) => !this.platoTaper || Number(p.idproducto) !== Number(this.platoTaper.idproducto))
            .slice(0, 14);

        const baseIds = new Set(this.categoriasAccesoRapidoBase.map((c) => c.id));
        const extrasMap = new Map<number, string>();
        for (const p of ordenados) {
            const idCat = Number(p.idcategoria);
            const nomCat = String(p.categoria?.nombre || '').trim();
            if (idCat && nomCat && !baseIds.has(idCat) && !extrasMap.has(idCat)) {
                extrasMap.set(idCat, nomCat);
            }
        }
        const extras = Array.from(extrasMap.entries()).map(([id, label]) => ({
            id,
            label,
            icono: 'pi pi-tags'
        }));
        const todosMenosOtros = this.categoriasAccesoRapidoBase.filter((c) => c.id !== 6);
        const otros = this.categoriasAccesoRapidoBase.find((c) => c.id === 6);
        this.categoriasAccesoRapido = [...todosMenosOtros, ...extras, ...(otros ? [otros] : [])];
    }

    private normalizarTextoBusqueda(texto: string): string {
        return String(texto || '')
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/\b1\.5\s*l\b|\b1\s*1\/2\s*l\b/g, '1 1/2 litro')
            .replace(/\b1\s*l\b/g, '1 litro')
            .replace(/\bmedio\s*litro\b|\b0\.5\s*l\b/g, '1/2 litro')
            .replace(/[,+]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    private tokenCoincide(haystackNorm: string, word: string): boolean {
        if (haystackNorm.includes(word)) return true;
        // Tolerar singular/plural en español (ej. "mariscos" <-> "marisco")
        if (word.length >= 4 && word.endsWith('s')) {
            const singular = word.slice(0, -1);
            if (haystackNorm.includes(singular)) return true;
        }
        if (word.length >= 5 && word.endsWith('es')) {
            const singularEs = word.slice(0, -2);
            if (haystackNorm.includes(singularEs)) return true;
        }
        return false;
    }

    get platosFiltrados(): any[] {
        const queryRaw = String(this.buscarPlato || '').trim();
        let base = this.catalogoPlatos;

        if (!queryRaw) {
            if (this.categoriaFiltroActiva === 'top') {
                return this.platosMasPedidos;
            }
            if (typeof this.categoriaFiltroActiva === 'number') {
                return base.filter((p) => Number(p.idcategoria) === this.categoriaFiltroActiva);
            }
            return base;
        }

        // Si escribe un número puro, priorizar coincidencia por número de carta
        if (/^\d+$/.test(queryRaw)) {
            const exactos = base.filter((p) => String(p.numero_carta) === queryRaw);
            const parciales = base.filter(
                (p) =>
                    String(p.numero_carta) !== queryRaw &&
                    (String(p.numero_carta || '').includes(queryRaw) ||
                        this.normalizarTextoBusqueda(p.nombre).includes(queryRaw))
            );
            return [...exactos, ...parciales];
        }

        const words = this.normalizarTextoBusqueda(queryRaw)
            .split(' ')
            .filter((w) => w.length > 0);

        return base.filter((p) => {
            const searchable = this.normalizarTextoBusqueda(
                `${p.nombre || ''} ${p.acronimo || ''} ${p.categoria?.nombre || ''} ${p.numero_carta || ''}`
            );
            return words.every((w) => this.tokenCoincide(searchable, w));
        });
    }

    seleccionarCategoriaRapida(catId: 'top' | 'todos' | number): void {
        this.categoriaFiltroActiva = catId;
        if (this.buscarPlato) {
            this.buscarPlato = '';
        }
    }

    getCategoriaCorto(plato: any): string {
        const idCat = Number(plato?.idcategoria);
        switch (idCat) {
            case 1: return 'Dúo';
            case 2: return 'Personal';
            case 3: return 'Trío';
            case 4: return 'Piqueo';
            case 5: return 'Bebida';
            case 6: return 'Otros';
            case 7: return 'Porci\u00f3n';
            case 8: return 'Promoci\u00f3n';
            default: return plato?.categoria?.nombre || 'Carta';
        }
    }

    get esAdministrador(): boolean {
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

    /** Lista filtrada únicamente con pedidos activos de Delivery (mesa === 0), sin duplicados y del más reciente al más antiguo. */
    get pedidosDelivery(): any[] {
        if (!Array.isArray(this.Pedidos) || this.Pedidos.length === 0) return [];
        const vistos = new Set<any>();
        const unicos: any[] = [];
        for (const p of this.Pedidos) {
            if (!p) continue;
            const esMesaCero = Number((p as any).mesa) === 0 && String((p as any).mesa).trim() !== '';
            const activo = (p as any).estado === undefined || (p as any).estado == 1 || p.estado === true;
            if (!esMesaCero || !activo) continue;
            if (vistos.has(p.idpedido)) continue;
            vistos.add(p.idpedido);
            unicos.push(p);
        }
        return unicos.sort((a, b) => Number(b.idpedido || 0) - Number(a.idpedido || 0));
    }

    getTotalPedidoItem(pedido: any): string {
        if (!pedido) return '0.00';
        if (pedido.total != null && Number(pedido.total) > 0) {
            return Number(pedido.total).toFixed(2);
        }
        const detalles = Array.isArray(pedido.pedidodetalle) ? pedido.pedidodetalle : [];
        const sum = detalles.reduce((acc: number, d: any) => acc + (Number(d?.cantidad) || 0) * (Number(d?.precioU ?? d?.preciounitario) || 0), 0);
        return sum.toFixed(2);
    }

    getUnidadesPedidoItem(pedido: any): number {
        const detalles = Array.isArray(pedido?.pedidodetalle) ? pedido.pedidodetalle : [];
        return detalles.reduce((acc: number, d: any) => acc + (Number(d?.cantidad) || 0), 0);
    }

    getTiempoPedidoItem(pedido: any): string {
        if (pedido?.created_at) {
            const createdTime = new Date(pedido.created_at);
            if (!isNaN(createdTime.getTime())) {
                const diffMinutes = Math.max(0, Math.floor((Date.now() - createdTime.getTime()) / 60000));
                if (diffMinutes < 60) return `${diffMinutes} min`;
                const h = Math.floor(diffMinutes / 60);
                const m = diffMinutes % 60;
                return m > 0 ? `${h}h ${m}m` : `${h}h`;
            }
        }
        return pedido?.pedido_hora || '';
    }

    /** Total de unidades (platos) de todos los pedidos de la cuenta de la mesa. */
    getUnidadesCuenta(pedidos: any[]): number {
        return (pedidos || []).reduce(
            (acc: number, p: any) =>
                acc + (p?.pedidodetalle || []).reduce((s: number, d: any) => s + (Number(d?.cantidad) || 0), 0),
            0
        );
    }

    getCantidadProductoEnPedido(idproducto: number): number {
        if (!idproducto || !this.NuevoPedido?.pedidodetalle) return 0;
        return this.NuevoPedido.pedidodetalle
            .filter((d) => Number(d.idproducto) === Number(idproducto) && Number(d.total) > 0)
            .reduce((sum, d) => sum + (Number(d.cantidad) || 0), 0);
    }

    getTotalUnidadesPedido(): number {
        if (!this.NuevoPedido?.pedidodetalle) return 0;
        return this.NuevoPedido.pedidodetalle
            .filter((d) => Number(d.idproducto) > 0 && Number(d.total) > 0)
            .reduce((sum, d) => sum + (Number(d.cantidad) || 0), 0);
    }

    restarProductoRapido(idproducto: number, event: Event): void {
        event.stopPropagation();
        if (!this.NuevoPedido?.pedidodetalle) return;
        // Buscar la última línea de este producto en el pedido actual
        for (let i = this.NuevoPedido.pedidodetalle.length - 1; i >= 0; i--) {
            const item = this.NuevoPedido.pedidodetalle[i];
            if (Number(item.idproducto) === Number(idproducto) && Number(item.total) > 0) {
                if (item.cantidad > 1) {
                    item.cantidad--;
                    item.total = item.cantidad * item.preciounitario;
                } else {
                    this.NuevoPedido.pedidodetalle.splice(i, 1);
                }
                this.cd.detectChanges();
                return;
            }
        }
    }

    BuscarPlatoSearchText(buscarPlato: string) {
        if (!buscarPlato || buscarPlato.trim() === '') {
            this.buscarPlato = '';
            this.categoriaFiltroActiva = 'top';
        } else {
            this.buscarPlato = buscarPlato;
        }
        if (this.catalogoPlatos.length === 0) {
            this.cargarCatalogoYPopulares();
        }
        this.cd.detectChanges();
    }

    agregarProducto(element: any, arg1: boolean = true) {
        if (!element || !element.idproducto) return;

        const precio = Number(element.preciounitario) || 0;
        const esTaperOBebida =
            Number(element.idproducto) === 85 ||
            Number(element.idcategoria) === 5 ||
            String(element.nombre || '').trim().toLowerCase() === 'taper';

        // Para Taper o Bebidas sin personalización previa, acumular cantidad en una sola línea limpia
        if (esTaperOBebida && this.NuevoPedido?.pedidodetalle) {
            const existente = this.NuevoPedido.pedidodetalle.find(
                (d) =>
                    Number(d.idproducto) === Number(element.idproducto) &&
                    Number(d.total) > 0 &&
                    (!d.idtoppings || d.idtoppings.every((t: any) => !t.idtoppings || t.idtoppings === 0))
            );
            if (existente) {
                existente.cantidad = (Number(existente.cantidad) || 1) + 1;
                existente.total = existente.cantidad * existente.preciounitario;
                this.dispararFeedbackPlato(Number(element.idproducto));
                this.cd.detectChanges();
                return;
            }
        }

        this.NuevoPedido.pedidodetalle.push({
            nombre: element.acronimo || element.nombre || '',
            idproducto: element.idproducto || 0,
            preciounitario: precio,
            cantidad: 1,
            total: precio,
            pedido_estado: undefined,
            lugarpedido: '0',
            idpedido: 0,
            idtoppings: [{ idtoppings: 0, nombre: '' }],
            id_created_at: undefined,
            idpedidodetalle: 0
        });

        this.dispararFeedbackPlato(Number(element.idproducto));
        this.cd.detectChanges();
    }

    private dispararFeedbackPlato(idproducto: number): void {
        this.ultimoPlatoAgregadoId = idproducto;
        if (this.feedbackPlatoTimeout) {
            clearTimeout(this.feedbackPlatoTimeout);
        }
        this.feedbackPlatoTimeout = setTimeout(() => {
            this.ultimoPlatoAgregadoId = null;
            this.cd.detectChanges();
        }, 420);
    }
    returntoMesas() {
        this.isOrderViewActive = false;
        this.mesaSeleccionada = null;
        this.pedido_mesa_status = false;
        this.isDeliveryCollapsed = false;
    }
    toggleDeliveryCollapse() {
        this.isDeliveryCollapsed = !this.isDeliveryCollapsed;
        try {
            localStorage.setItem('right_sidebar_collapsed', String(this.isDeliveryCollapsed));
        } catch {}
    }
    incrementnewPedido(product: NuevoPedidodetalle) {
        product.cantidad++;
        product.total = product.cantidad * product.preciounitario;
    }

    decrementnewPedido(product: NuevoPedidodetalle) {
        if (product.cantidad > 1) {
            product.cantidad--;
            product.total = product.cantidad * product.preciounitario;
        }
    }
    remove(product: Products) {
        const index = this.products.indexOf(product);
        if (index > -1) {
            this.products.splice(index, 1);
        }
    }

    total() {
        return this.NuevoPedido.pedidodetalle.reduce((sum, product) => sum + product.preciounitario * product.cantidad, 0) - this.discount;
    }

    async EditarPedido() {
        if (!this.mesaSeleccionada) {
            alert('Seleccione una mesa para crear el pedido');
            return;
        }

        try {
            // 1️⃣ Preparamos los datos
            const pedido = this.NuevoPedido;
            this.NuevoPedido.comentario = this.comentarios;
            if (!this.NuevoPedido.fecha) {
                this.NuevoPedido.fecha = await this.supabaseService.getFechaPeruHoy();
            }
            const detalles = this.NuevoPedido.pedidodetalle.map((element) => ({
                ...element,
                idpedido: pedido.idpedido,
                id_created_at: 1
            }));

            // 2️⃣ Ejecutamos la transacción completa (pedido + detalles)
            const { data, error } = await this.PedidoService.editarPedidoCompleto(pedido, detalles);

            if (error || !data?.success) {
                throw new Error(data?.error || error?.message || 'Error al editar pedido');
            }

            if (pedido.idpedido) {
                try {
                    const silenciadosStr = sessionStorage.getItem('pedidos_wa_silenciados');
                    const silenciados = silenciadosStr ? JSON.parse(silenciadosStr) : [];
                    if (!silenciados.includes(Number(pedido.idpedido))) {
                        silenciados.push(Number(pedido.idpedido));
                        sessionStorage.setItem('pedidos_wa_silenciados', JSON.stringify(silenciados));
                    }
                } catch {}
            }

            // Reset estado_cocina to 0
            this.PedidoService.updateEstadoCocina(pedido.idpedido, 0).subscribe({
                next: () => {},
                error: (err) => console.error('Error resetting estado_cocina:', err)
            });

            // 3️⃣ Refrescamos las mesas y mostramos mensaje
            this.notificarCambioPedidosGlobal(this.mesaSeleccionada?.numero);
            await this.cargarMesas();

            setTimeout(() => {
                this.isLoading = false;
                this.isOrderViewActive = false;
                if (this.mesaSeleccionada) {
                    const num = this.mesaSeleccionada.numero;
                    const refreshed = this.mesas.find((m) => m.numero == num) || this.mesaSeleccionada;
                    // For deliveries where numero == '0', we must assign the fresh idpedido
                    if (num === '0') {
                        // Deliveries logic to auto-select would happen here if we tracked idpedido differently,
                        // For now we just safely callccionarMesa
                        this.seleccionarMesa(refreshed);
                    } else {
                        this.seleccionarMesa(refreshed);
                    }
                }
            }, 1000);

            this.messageService.add({
                severity: 'success',
                summary: 'Successful',
                detail: 'Pedido modificado correctamente',
                life: 3000
            });

            setTimeout(() => {
                this.generateCocinaPDF(data.data || this.NuevoPedido);
            }, 1500);
        } catch (error) {
            console.error('Error en el proceso completo:', error);

            this.messageService.add({
                severity: 'error',
                summary: 'Error',
                detail: 'Ocurrió un error al modificar el pedido. No se aplicaron los cambios.',
                life: 3000
            });
        }
    }

    trashPedido(pedido: NuevoPedidodetalle) {
        const index = this.NuevoPedido.pedidodetalle.indexOf(pedido);
        if (index > -1) {
            this.NuevoPedido.pedidodetalle.splice(index, 1);
        }

        this.messageService.add({
            severity: 'success',
            summary: 'Successful',
            detail: 'Se elimino correctamente',
            life: 3000
        });
    }

    async deletePedido() {
        if (!this.motivo) {
            this.motivoTextarea.nativeElement.focus();
            this.messageService.add({
                severity: 'warn',
                summary: 'Aviso',
                detail: 'Ingresar motivo de eliminaciòn',
                life: 3000
            });
            return;
        }
        if (!this.responsable) {
            this.responsableTextarea.nativeElement.focus();
            this.messageService.add({
                severity: 'warn',
                summary: 'Aviso',
                detail: 'Ingresar respopnsable de eliminaciòn',
                life: 3000
            });
            return;
        }
        (await this.PedidoService.deletePedido(this.NuevoPedido.idpedido, this.motivo, this.responsable)).subscribe((response) => {
            this.notificarCambioPedidosGlobal(this.mesaSeleccionada?.numero);
            this.LimpiarNuevoPedido();
            this.cargarMesas();
            this.mesaSeleccionada = null;
            this.eliminarPedidoDialog = false;
            this.cd.detectChanges(); // Forzar detección de cambios
            this.messageService.add({
                severity: 'success',
                summary: 'Successful',
                detail: 'Product Deleted',
                life: 3000
            });
        });
    }

    FunctionButtonPedido(pedido: NuevoPedido) {
        if (this.tipomodal === 'Registrar') {
            this.RegistrarPedido();
        } else if (this.tipomodal === 'Editar') {
            this.EditarPedido();
        }
    }

    async RegistrarPedido() {
        this.isLoading = true; // Activar el loader
        if (this.mesaSeleccionada) {
            if (this.mesaSeleccionada.numero == '0') {
                if (!this.NuevoPedido.cliente || this.NuevoPedido.cliente?.trim() === '') {
                    document.getElementById('cliente')?.focus();
                    this.messageService.add({
                        severity: 'info',
                        summary: 'Ingresar Cliente',
                        detail: 'Debes ingresar el Cliente para registrar el pedido',
                        life: 3000
                    });
                    this.isLoading = false;
                    return;
                }
            } else {
                if (this.selectedMozo.idpersona == null) {
                    this.messageService.add({
                        severity: 'info',
                        summary: 'Ingresar Producto',
                        detail: 'Seleccione un mozo',
                        life: 3000
                    });
                    this.isLoading = false;
                    return;
                }
                this.NuevoPedido.idmozo = this.selectedMozo.idpersona;
            }

            if (this.NuevoPedido.pedidodetalle.length == 0) {
                this.messageService.add({
                    severity: 'info',
                    summary: 'Ingresar Producto',
                    detail: 'Seleccione un producto para registrar el pedido',
                    life: 3000
                });
                this.isLoading = false;
                return;
            }

            // 🛡️ Protección contra pedidos duplicados en una misma mesa (sincroniza antes con BD)
            if (this.mesaSeleccionada.numero != '0') {
                await this.ListarPedidos(true);
                const pedidoExistente = this.Pedidos.find((p) => String(p.mesa).trim() === String(this.mesaSeleccionada?.numero).trim() && ((p as any).estado == 1 || p.estado === true));
                if (pedidoExistente) {
                    this.messageService.add({
                        severity: 'info',
                        summary: 'Agregando a pedido activo',
                        detail: `La Mesa ${this.mesaSeleccionada.numero} ya tiene el pedido #${pedidoExistente.idpedido}. Se anexan los platos al pedido existente.`,
                        life: 4000
                    });
                    this.NuevoPedido.idpedido = pedidoExistente.idpedido;
                    this.tipomodal = 'Editar';
                    const idsNuevos = new Set(this.NuevoPedido.pedidodetalle.map((d: any) => d.idpedidodetalle).filter(Boolean));
                    const platosExistentes = (pedidoExistente.pedidodetalle || [])
                        .filter((d: any) => !idsNuevos.has(d.idpedidodetalle))
                        .map((det: any) => ({
                            idpedidodetalle: det.idpedidodetalle || 0,
                            idpedido: pedidoExistente.idpedido,
                            nombre: det.producto?.nombre || det.nombre || 'PLATO',
                            idproducto: det.idproducto,
                            preciounitario: det.precioU != null ? Number(det.precioU) : Number(det.preciounitario) || 0,
                            cantidad: Number(det.cantidad) || 1,
                            descripcion: det.descripcion || '',
                            total: det.total != null ? Number(det.total) : (Number(det.cantidad) || 1) * (Number(det.precioU) || 0),
                            estado: det.estado || false,
                            lugarpedido: det.lugarpedido || '',
                            comentario: det.comentario || '',
                            idtoppings: [],
                            id_created_at: 1,
                            pedido_estado: undefined,
                            producto: det.producto
                        }));
                    this.NuevoPedido.pedidodetalle = [...platosExistentes, ...this.NuevoPedido.pedidodetalle];
                    await this.EditarPedido();
                    return;
                }
            }

            try {
                // 1️⃣ Preparamos los datos
                const pedido = this.NuevoPedido;
                const fechaPeru = await this.supabaseService.getFechaPeruHoy();

                this.NuevoPedido.comentario = this.comentarios;
                this.NuevoPedido.fecha = fechaPeru;
                this.NuevoPedido.mesa = this.mesaSeleccionada.numero;
                (this.NuevoPedido as any).es_chatbot = false;

                const detalles = this.NuevoPedido.pedidodetalle.map((element) => ({
                    ...element,
                    idpedido: pedido.idpedido,
                    id_created_at: 1
                }));

                // 2️⃣ Ejecutamos la transacción completa (pedido + detalles)
                const { data, error } = await this.PedidoService.insertarPedidoCompleto(pedido, detalles);
                if (error || !data?.success) {
                    throw new Error(data?.error || error?.message || 'Error al registrar pedido');
                }

                // Silenciar este pedido para que no dispare alerta de nuevo pedido en este navegador
                if (data?.idpedido) {
                    try {
                        const silenciadosStr = sessionStorage.getItem('pedidos_wa_silenciados');
                        const silenciados = silenciadosStr ? JSON.parse(silenciadosStr) : [];
                        silenciados.push(Number(data.idpedido));
                        sessionStorage.setItem('pedidos_wa_silenciados', JSON.stringify(silenciados));
                    } catch {}
                }
                this.notificarCambioPedidosGlobal(this.mesaSeleccionada.numero);
                await this.cargarMesas();
                setTimeout(() => {
                    this.isLoading = false;
                    this.isOrderViewActive = false;
                    if (this.mesaSeleccionada) {
                        const num = this.mesaSeleccionada.numero;
                        const refreshed = this.mesas.find((m) => m.numero == num) || this.mesaSeleccionada;
                        if (num === '0') {
                            if (data?.idpedido) {
                                refreshed.idpedido = data.idpedido;
                            }
                            this.seleccionarMesa(refreshed);
                        } else {
                            this.seleccionarMesa(refreshed);
                        }
                    }
                }, 1000);

                this.messageService.add({
                    severity: 'success',
                    summary: 'Successful',
                    detail: 'Pedido ingresado correctamente',
                    life: 3000
                });

                setTimeout(() => {
                    this.generateCocinaPDF(data);
                }, 1000);
            } catch (error) {
                console.error('Error en el proceso completo:', error);

                this.messageService.add({
                    severity: 'error',
                    summary: 'Error',
                    detail: 'Ocurrió un error al insertar el pedido. No se aplicaron los cambios.',
                    life: 3000
                });
            }

            // } catch (error) {
            //     console.error('Error en el proceso completo:', error);

            //     this.messageService.add({
            //         severity: 'error',
            //         summary: 'Error',
            //         detail: 'Ocurrió un error al modificar el pedido. No se aplicaron los cambios.',
            //         life: 3000
            //     });
            // }

            // this.PedidoService.insertPedido(this.NuevoPedido, this.mesaSeleccionada.numero, this.comentarios)
            //     .pipe(
            //         switchMap((pedidoResponse: any) => {
            //             debugger;
            //             const pedidoId = pedidoResponse.data.idpedido;
            //             if (this.mesaSeleccionada?.numero == '0') {
            //                 this.mesaSeleccionada.idpedido = pedidoId; // Asignar el ID del pedido insertado
            //             }
            //             // Creamos un array de observables para los detalles
            //             const detallesObservables = this.NuevoPedido.pedidodetalle.map((element) => {
            //                 element.idpedido = pedidoId;
            //                 return this.PedidoService.insertPedidoDetalle(element);
            //             });

            //             // Usamos forkJoin para esperar a que TODOS los detalles se completen
            //             return forkJoin(detallesObservables);
            //         })
            //     )
            //     .subscribe({
            //         next: async () => {
            //             await this.cargarMesas();

            //             setTimeout(() => {
            //                 this.isLoading = false;
            //                 if (this.mesaSeleccionada) {
            //                     this.seleccionarMesa(this.mesaSeleccionada);
            //                 }
            //             }, 1000);

            //             this.messageService.add({
            //                 severity: 'success',
            //                 summary: 'Successful',
            //                 detail: 'Pedido registrado correctamente',
            //                 life: 3000
            //             });
            //         },
            //         error: (error) => {
            //             console.error('Error en el proceso completo:', error);
            //             this.messageService.add({
            //                 severity: 'error',
            //                 summary: 'Error',
            //                 detail: 'Ocurrió un error al registrar el pedido',
            //                 life: 3000
            //             });
            //         }
            //     });
        } else {
            alert('Seleccione una mesa para crear el pedido');
        }
    }

    editar(mesa: Mesa, pedido: NuevoPedido): void {
        this.buscarPlato = '';
        this.pedido_mesa_status = false;
        this.isOrderViewActive = true;
        this.tipomodal = 'Editar'; // Asegurar que el modal quede en modo Editar
        this.mesaSeleccionada = mesa;
        let status_array: any[] = [];
        if (mesa.numero == '0') {
            status_array = this.Pedidos.filter((p) => p.idpedido === pedido.idpedido);
        } else {
            status_array = this.Pedidos.filter((p) => String(p.mesa).trim() === String(mesa.numero).trim() && ((p as any).estado == 1 || p.estado === true));
        }
        this.NuevoPedido = this.getPedidoClick(status_array);
        this.BuscarPlatoSearchText('');
    }
    getPedidoClick(status_array: any): NuevoPedido {
        var idtoppingsArray: { idtoppings: number; nombre: string }[] = [];

        if (status_array.length > 0) {
            this.selectedMozo = status_array[0]?.persona;

            // Recopilar todos los detalles si hubiera más de 1 pedido activo para la misma mesa
            let todosDetalles: any[] = [];
            status_array.forEach((p: any) => {
                if (p.pedidodetalle && p.pedidodetalle.length > 0) {
                    todosDetalles.push(...p.pedidodetalle);
                }
            });

            const detallesMapeados = todosDetalles.map((pedido: any) => ({
                idpedidodetalle: pedido.idpedidodetalle || 0,
                idpedido: pedido.idpedido || status_array[0]?.idpedido || 0,
                nombre: pedido.producto?.nombre || pedido.nombre || 'PLATO',
                idproducto: pedido.idproducto || 0,
                preciounitario: pedido.precioU != null ? Number(pedido.precioU) : Number(pedido.preciounitario) || 0,
                cantidad: Number(pedido.cantidad) || 0,
                descripcion: pedido.descripcion || '',
                total: pedido.total != null ? Number(pedido.total) : (Number(pedido.cantidad) || 0) * (Number(pedido.precioU) || 0),
                estado: pedido.estado || false,
                lugarpedido: pedido.lugarpedido || '',
                comentario: pedido.comentario || '',
                idtoppings: [],
                id_created_at: undefined,
                pedido_estado: undefined,
                producto: pedido.producto
            }));

            const sumaTotal = detallesMapeados.reduce((sum: number, product: any) => sum + Number(product.preciounitario || 0) * Number(product.cantidad || 0), 0);

            this.NuevoPedido = {
                idpedido: status_array[0]?.idpedido || 0,
                lugarpedido: undefined,
                pedido_estado: undefined,
                nombre: undefined,
                cantidad: detallesMapeados.length,
                descripcion: '',
                estado: false,
                lugar: '',
                preciounitario: 0,
                total: sumaTotal,
                descuento: Number(status_array[0]?.descuento) || 0,
                comentario: status_array[0]?.comentario || '',
                pedidodetalle: detallesMapeados,
                visa: Number(status_array[0]?.visa) || 0,
                yape: Number(status_array[0]?.yape) || 0,
                plin: Number(status_array[0]?.plin) || 0,
                efectivo: Number(status_array[0]?.efectivo) || 0,
                cliente: status_array[0]?.cliente || '',
                idmozo: status_array[0]?.persona == undefined ? null : status_array[0]?.persona.idpersona,
                fecha: status_array[0]?.fecha ? String(status_array[0].fecha).slice(0, 10) : undefined
            };

            todosDetalles.forEach((element: any) => {
                var toppings = element.toppings;
                if (toppings) {
                    var topings_ = toppings.split(',');
                    idtoppingsArray = [];
                    topings_.forEach((elementopping: any) => {
                        const topping = this.multiselectToppings.find((t: any) => t.idtoppings == elementopping);
                        if (topping) idtoppingsArray.push({ idtoppings: topping.idtoppings, nombre: topping.nombre });
                        const lastDetalle = this.NuevoPedido.pedidodetalle.find((detalle) => detalle.idpedidodetalle == element.idpedidodetalle);
                        if (lastDetalle) {
                            lastDetalle.idtoppings = [...idtoppingsArray];
                        }
                    });
                }
            });

            this.comentarios = status_array[0].comentario || '';
        } else {
            // alert(2)
            // alert('No hay pedidos en esta mesa');
        }
        if (this.mesaSeleccionada?.numero == '0') {
            this.NuevoPedido.delivery = 1;
        }
        return this.NuevoPedido;
    }

    getNombreMozo(idmozo: any): any {
        if (!this.AperturaHoy || !this.AperturaHoy[0] || !this.AperturaHoy[0].trabajadores) {
            return '';
        }

        var Trabajadores_Array = this.AperturaHoy[0].trabajadores.split(',').map((id: string) => parseInt(id.trim()));

        if (this.mozos && this.mozos.length > 0) {
            const mozo = this.mozos.find((m: { idpersona: number }) => m.idpersona === idmozo && Trabajadores_Array.includes(m.idpersona));
            return mozo ? mozo.nombres : '';
        }

        return '';
    }

    async cargarMesas(): Promise<void> {
        return new Promise((resolve, reject) => {
            this.LimpiarNuevoPedido(true);
            this.homeService.getMesas().subscribe({
                next: async (response) => {
                    if (response.success) {
                        this.mesas = response.data;
                        this.estadomesa = {};
                        this.mesas.forEach((element: any) => {
                            this.estadomesa[element.numero] = { mesa: element.numero, value: 0, piso: element.piso };
                        });
                        this.ListarPedidos();
                        resolve();
                    } else {
                        this.messageService.add({ severity: 'error', summary: 'Error', detail: 'Error al consultar las mesas', life: 3000 });
                        resolve();
                    }
                },
                error: (error) => {
                    console.error('Error al intentar consultar', error);
                    this.messageService.add({ severity: 'error', summary: 'Error', detail: 'Hubo un problema al conectar con el servidor', life: 3000 });
                    resolve();
                }
            });
        });
    }

    showModal() {
        this.displayModalCalculator = true;
        this.numeroPlato = null;
    }

    pricechange(pedidosnew: NuevoPedidodetalle) {
        if (pedidosnew.preciounitario > 0) {
            pedidosnew.total = pedidosnew.cantidad * pedidosnew.preciounitario;
        }
    }

    async ListarPedidos(silencioso: boolean = false): Promise<void> {
        if (this.pedidosSyncInFlight) {
            return this.pedidosSyncInFlight;
        }

        const run = new Promise<void>((resolve) => {
            this.PedidoService.ListarPedidosMesa().subscribe({
                next: (response) => {
                    if (response.success) {
                        this.Pedidos = response.data || [];
                        Object.values(this.estadomesa).forEach((element: any) => {
                            if (element.mesa != 0) {
                                const hayPedido = this.Pedidos.some(
                                    (pedido: any) =>
                                        String(pedido.mesa).trim() === String(element.mesa).trim() &&
                                        (pedido.estado == 1 || pedido.estado === true)
                                );
                                element.value = hayPedido ? 1 : 0;
                            }
                        });
                        if (this.Pedidos.length === 0 && !this.isOrderViewActive) {
                            this.LimpiarNuevoPedido();
                        }

                        // Si está viendo la cuenta de una mesa abierta, mantenerla sincronizada con otros dispositivos
                        if (!this.isOrderViewActive && this.mesaSeleccionada && this.pedido_mesa_status) {
                            const num = String(this.mesaSeleccionada.numero).trim();
                            if (num !== '0') {
                                const activo = this.estadomesa?.[num]?.value === 1;
                                if (activo) {
                                    this.hydrateNuevoPedido(num, true, this.mesaSeleccionada);
                                } else {
                                    this.mesaSeleccionada = null;
                                    this.pedido_mesa_status = false;
                                    this.LimpiarNuevoPedido();
                                }
                            } else if (this.NuevoPedido?.idpedido) {
                                const existeDelivery = this.Pedidos.some(
                                    (p: any) => Number(p.idpedido) === Number(this.NuevoPedido.idpedido) && (p.estado == 1 || p.estado === true)
                                );
                                if (!existeDelivery) {
                                    this.mesaSeleccionada = null;
                                    this.pedido_mesa_status = false;
                                    this.LimpiarNuevoPedido();
                                }
                            }
                        }

                        this.estadomesa = { ...this.estadomesa };
                        this.cd.detectChanges();
                    } else if (!silencioso) {
                        this.messageService.add({ severity: 'error', summary: 'Error', detail: 'Error al consultar los pedidos de las mesas', life: 3000 });
                    }
                    resolve();
                },
                error: (error) => {
                    console.error('Error al intentar consultar', error);
                    if (!silencioso) {
                        this.messageService.add({ severity: 'error', summary: 'Error', detail: 'Hubo un problema al conectar con el servidor', life: 3000 });
                    }
                    resolve();
                }
            });
        }).finally(() => {
            this.pedidosSyncInFlight = null;
        });

        this.pedidosSyncInFlight = run;
        return run;
    }

    getTiempoTranscurrido(numeroMesa: string): string {
        const pedido = this.Pedidos.find((p) => String(p.mesa).trim() === String(numeroMesa).trim() && ((p as any).estado == 1 || p.estado === true));
        if (pedido && pedido['created_at']) {
            const createdTime = new Date(pedido['created_at']);
            const currentTime = new Date();
            const diffMinutes = Math.floor((currentTime.getTime() - createdTime.getTime()) / 60000);
            return `${diffMinutes} min`;
        }
        return '0 min';
    }

    // Helper method to get number of pedidos for a mesa
    getNumeroPedidos(numeroMesa: string): number {
        const pedidos = this.Pedidos.filter((p) => String(p.mesa).trim() === String(numeroMesa).trim() && ((p as any).estado == 1 || p.estado === true));
        if (pedidos.length === 0) return 0;
        return pedidos.reduce((total: number, p: any) => {
            const sumP = (p.pedidodetalle || []).reduce((sum: number, element: any) => sum + (Number(element.cantidad) || 0), 0);
            return total + sumP;
        }, 0);
    }

    irAMesaDePedido(pedido: any): void {
        if (!pedido) return;
        if (pedido.mesa == '0') {
            this.seleccionarMesa({ numero: '0', estado: '0', pedidos: [], idpedido: pedido.idpedido } as any);
        } else {
            const mesaEncontrada = this.mesas.find((m: any) => String(m.numero).trim() === String(pedido.mesa).trim());
            if (mesaEncontrada) {
                this.seleccionarMesa(mesaEncontrada);
            }
        }
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    generateCocinaPDFCard(pedido: any): void {
        this.isLoading = true;
        const targetId = pedido?.idpedido;

        const renderDoc = (dataCocina: any) => {
            const mesaValue = dataCocina?.mesa !== undefined && dataCocina?.mesa !== null && dataCocina?.mesa !== '' ? dataCocina.mesa : pedido?.mesa;

            const doc = this.generarComandaCocinaPdf({
                idpedido: dataCocina?.idpedido || targetId,
                mesa: mesaValue,
                cliente: dataCocina?.cliente || pedido?.cliente,
                created_at: dataCocina?.created_at || pedido?.created_at,
                comentario: dataCocina?.comentario || pedido?.comentario,
                pedidodetalle: dataCocina?.pedidodetalle && dataCocina.pedidodetalle.length > 0 ? dataCocina.pedidodetalle : pedido?.pedidodetalle || []
            });

            const pdfBlob = doc.output('blob');
            const targetMesa = mesaValue ? (String(mesaValue) === '0' ? 'Delivery' : `Mesa_${mesaValue}`) : 'Cocina';

            this.impresoraService.imprimirEnCocina(pdfBlob, `Comanda_${targetMesa}`).then((res) => {
                if (res.success) {
                    this.messageService.add({
                        severity: 'success',
                        summary: 'Comanda en Cocina',
                        detail: res.message || 'Comanda enviada a la impresora de Cocina',
                        life: 3000
                    });
                } else if (res.fallback) {
                    const pdfBlobUrl = URL.createObjectURL(pdfBlob);
                    this.PDFdescargar(pdfBlobUrl, 'Imprimir Comanda Cocina');
                }
            }).catch(() => {
                const pdfBlobUrl = URL.createObjectURL(pdfBlob);
                this.PDFdescargar(pdfBlobUrl, 'Imprimir Comanda Cocina');
            }).finally(() => {
                this.isLoading = false;
            });
        };

        if (!targetId) {
            renderDoc(pedido);
            return;
        }

        this.PedidoService.ShowProductosPdf(targetId, 'cocina').subscribe({
            next: (response: any) => {
                let dataCocina = response?.data;
                if (!dataCocina || !dataCocina.pedidodetalle || dataCocina.pedidodetalle.length === 0) {
                    dataCocina = pedido;
                }
                renderDoc(dataCocina);
            },
            error: () => {
                renderDoc(pedido);
            }
        });
    }

    pagarTodo(metodo: 'efectivo' | 'visa' | 'yape' | 'plin') {
        // Reiniciar todos y limpiar pagos digitales vinculados manualmente
        this.pagosDigitalesVinculadosIds = [];
        this.Pedido_cobrar.efectivo = 0;
        this.Pedido_cobrar.visa = 0;
        this.Pedido_cobrar.yape = 0;
        this.Pedido_cobrar.plin = 0;

        // Colocar el total en el método elegido
        this.Pedido_cobrar[metodo] = this.Pedido_cobrar.total;
    }

    get totalCobradoIngresado(): number {
        return +((Number(this.Pedido_cobrar?.efectivo) || 0) + (Number(this.Pedido_cobrar?.visa) || 0) + (Number(this.Pedido_cobrar?.yape) || 0) + (Number(this.Pedido_cobrar?.plin) || 0)).toFixed(2);
    }

    get diferenciaCobro(): number {
        const total = Number(this.Pedido_cobrar?.total) || 0;
        return +(this.totalCobradoIngresado - total).toFixed(2);
    }

    get pedidosAbiertosResumen(): PedidoAbiertoResumen[] {
        return (this.Pedidos || [])
            .filter((p: any) => p && (p.estado == 1 || p.estado === true))
            .map((p: any) => ({
                idpedido: Number(p.idpedido),
                mesa: String(p.mesa ?? '0').trim(),
                cliente: p.cliente || '',
                total: Number(this.getTotalPedidoItem(p)) || Number(p.total) || 0
            }));
    }

    onAbrirCobroDesdeNotificacion(ev: { pago: PagoDigitalNotificacion; pedido: PedidoAbiertoResumen }): void {
        const { pago, pedido } = ev;
        const mesaNum = String(pedido.mesa ?? '0').trim();
        let mesaObj: Mesa | undefined = this.mesas.find((m) => String(m.numero).trim() === mesaNum);
        if (!mesaObj) {
            mesaObj = { numero: mesaNum, estado: '1', pedidos: [] } as Mesa;
        }
        const pedidoMatch = (this.Pedidos || []).find((p: any) => Number(p.idpedido) === Number(pedido.idpedido));
        const nuevoPedArg = {
            ...this.NuevoPedido,
            idpedido: pedidoMatch ? pedidoMatch.idpedido : pedido.idpedido
        };

        this.CobrarDialog(mesaObj, nuevoPedArg);
        this.toggleVincularPagoDigital(pago);
    }

    estaPagoDigitalVinculado(pagoId: number): boolean {
        return this.pagosDigitalesVinculadosIds.includes(pagoId);
    }

    toggleVincularPagoDigital(pago: PagoDigitalNotificacion): void {
        const existe = this.pagosDigitalesVinculadosIds.includes(pago.id);
        if (existe) {
            this.pagosDigitalesVinculadosIds = this.pagosDigitalesVinculadosIds.filter((id) => id !== pago.id);
        } else {
            this.pagosDigitalesVinculadosIds = [...this.pagosDigitalesVinculadosIds, pago.id];
        }

        this.recalcularMontosPagosDigitales();
    }

    private recalcularMontosPagosDigitales(): void {
        if (!this.Pedido_cobrar) return;
        // Recalcular Yape y Plin únicamente a partir de las notificaciones reales vinculadas
        let sumaYape = 0;
        let sumaPlin = 0;
        for (const id of this.pagosDigitalesVinculadosIds) {
            const p = this.pagosDigitalesPendientes.find((item) => item.id === id);
            if (!p) continue;
            const campo = this.pagoDigitalService.obtenerCampoCobroPedido(p.metodo);
            if (campo === 'plin') {
                sumaPlin += Number(p.monto) || 0;
            } else {
                sumaYape += Number(p.monto) || 0;
            }
        }

        this.Pedido_cobrar.yape = +sumaYape.toFixed(2);
        this.Pedido_cobrar.plin = +sumaPlin.toFixed(2);
    }

    formatearHoraPagoDigital(iso?: string): string {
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

    refrescarPagosDigitalesEnCobro(): void {
        this.pagoDigitalService.cargarPagosHoy(false);
    }

    // Helper method to get mozo name for a mesa
    getNombreMozopedido(numeroMesa: string): string {
        // Find the pedido for this mesa
        const pedido = this.Pedidos.find((p) => p.mesa == numeroMesa);
        if (pedido && pedido.persona && pedido.persona.nombres) {
            // Return first name and first letter of last name
            const nombres = pedido.persona.nombres.split(' ');
            if (nombres.length > 1) {
                return `${nombres[0]} ${nombres[1].charAt(0)}.`;
            }
            return nombres[0];
        }
        return 'Sin mozo';
    }

    // Helper method to get total amount for a mesa
    getTotalMesa(numeroMesa: string): string {
        // Find all pedidos for this mesa and sum their totals
        const pedidos = this.Pedidos.filter((p) => p.mesa == numeroMesa);
        const total = pedidos.reduce((sum, pedido) => {
            return sum + (pedido.total || 0);
        }, 0);
        return total.toFixed(2);
    }
    seleccionarMesa(mesa: Mesa): void {
        this.isLoading = true;
        this.LimpiarNuevoPedido(false);

        // Switch to appropriate tab based on the table's floor
        if (String(mesa.piso) === '1') {
            this.activeTabIndex = 0;
        } else if (String(mesa.piso) === '2') {
            this.activeTabIndex = 1;
        }

        if (this.tipomodal === 'Editar') {
            this.mesaSeleccionada = null;
            this.NuevoPedido = {
                idpedido: 0,
                lugarpedido: undefined,
                pedido_estado: undefined,
                nombre: undefined,
                cantidad: 0,
                descripcion: '',
                estado: false,
                lugar: '',
                preciounitario: 0,
                total: 0,
                descuento: 0,
                comentario: '',
                pedidodetalle: [],
                visa: 0,
                yape: 0,
                plin: 0,
                efectivo: 0
            };
        }
        this.tipomodal = 'Registrar';
        // this.LimpiarNuevoPedido();
        this.comentarios = '';
        this.pedido_mesa_status = false;
        this.mesaSeleccionada = mesa;
        (this.NuevoPedido as any).es_chatbot = false;
        if (mesa.numero == '0') {
            this.BuscarPlatoSearchText('');

            // Delivery
            this.NuevoPedido.delivery = 1;
            (this.NuevoPedido as any).es_chatbot = false;
            this.NuevoPedido.comentario = '';
            if (mesa.idpedido && mesa.idpedido > 0) {
                var status_array = this.Pedidos.filter((p) => p.idpedido == mesa.idpedido);
                if (status_array.length > 0) {
                    this.pedido_mesa_status = true;
                    this.tipomodal = 'Editar';
                } else {
                    this.tipomodal = 'Registrar';
                    if (this.mozosSeleccionadosApertura && this.mozosSeleccionadosApertura.length === 1) {
                        this.selectMozo(this.mozosSeleccionadosApertura[0]);
                    } else {
                        this.mozoDialog = true;
                        this.selectedMozo = [];
                    }
                }
            } else {
                this.NuevoPedido.idmozo = 1;
                this.selectedMozo = { idmozo: 1, nombre: 'Delivery' };
                this.isOrderViewActive = true;
            }
        } else {
            this.NuevoPedido.delivery = 0;
            if (this.Pedidos) {
                var status_array = this.Pedidos.filter((p) => String(p.mesa).trim() === String(mesa.numero).trim());
                if (status_array.length > 0) {
                    this.pedido_mesa_status = true;
                    this.tipomodal = 'Editar';
                } else {
                    this.pedido_mesa_status = false;
                    this.tipomodal = 'Registrar';
                    if (this.mozosSeleccionadosApertura && this.mozosSeleccionadosApertura.length === 1) {
                        this.selectMozo(this.mozosSeleccionadosApertura[0]);
                    } else {
                        this.mozoDialog = true;
                    }
                }
            } else {
                this.pedido_mesa_status = false;
            }
        }

        if (this.pedido_mesa_status) {
            this.hydrateNuevoPedido(mesa.numero, this.pedido_mesa_status, this.mesaSeleccionada);
        }

        // Fix: Ensure timeout callback properly handles component state
        setTimeout(() => {
            if (this.isLoading) {
                this.isLoading = false;
            }

            if (this.pedido_mesa_status) {
                this.highlightToolbar = true;
                this.cd.detectChanges(); // ensure view updates before scrolling

                const isResponsive = typeof window !== 'undefined' && window.innerWidth <= 991;

                if (isResponsive) {
                    setTimeout(() => {
                        const cuentaEl = document.getElementById('mesa-cuenta-panel') || document.getElementById('panel-mesa-cuenta');
                        if (cuentaEl) {
                            cuentaEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }
                    }, 50);
                } else {
                    const toolbarEl = document.getElementById('action-buttons-toolbar');
                    if (toolbarEl) {
                        toolbarEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    }
                }

                setTimeout(() => {
                    this.highlightToolbar = false;
                    this.cd.detectChanges();
                }, 1800);
            }
        }, 300);
    }
    loadImageBase64(path: string): Promise<string> {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.src = path;
            img.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                if (!ctx) return reject('No se pudo obtener el contexto del canvas');
                ctx.drawImage(img, 0, 0);
                const dataURL = canvas.toDataURL('image/png');
                resolve(dataURL);
            };
            img.onerror = (error) => reject(error);
        });
    }

    async generatePDF(pedido: NuevoPedido) {
        this.isLoading = true;
        await this.cargarDatosEmpresa();

        // Determinar logo de la empresa (custom de Datos de la Empresa o fallback a assets)
        let base64Logo: string | null = null;
        if (this.empresaData?.imagen && this.empresaData.imagen.startsWith('data:image')) {
            base64Logo = this.empresaData.imagen;
        } else {
            const savedLogo = localStorage.getItem('logo');
            if (savedLogo && savedLogo.startsWith('data:image')) {
                base64Logo = savedLogo;
            } else {
                base64Logo = await this.loadImageBase64('assets/img/logo.png').catch(() => null);
            }
        }

        let targetId = pedido?.idpedido || this.NuevoPedido?.idpedido;
        if (!targetId && this.mesaSeleccionada) {
            const found = this.Pedidos.find((p) => String(p.mesa).trim() === String(this.mesaSeleccionada?.numero).trim());
            if (found) targetId = found.idpedido;
        }

        const renderTicketDoc = (ticketData: any) => {
            const items = ticketData.pedidodetalle || [];
            const nombreEmpresa = this.empresaData?.nombre_empresa || localStorage.getItem('nombre_empresa') || 'El Puerto Cevichero de Willy';
            const rucEmpresa = this.empresaData?.ruc || localStorage.getItem('empresa_ruc') || '20431738806';
            const direccionEmpresa = this.empresaData?.direccion || localStorage.getItem('empresa_direccion') || '';
            const celularEmpresa = this.empresaData?.celular || localStorage.getItem('empresa_celular') || '';

            // Estimación dinámica de altura
            let calcHeight = 8;
            if (base64Logo) calcHeight += 26;
            calcHeight += 6;
            if (rucEmpresa) calcHeight += 3.5;
            if (direccionEmpresa) calcHeight += (Math.ceil(direccionEmpresa.length / 38) || 1) * 3.5;
            if (celularEmpresa) calcHeight += 3.5;
            calcHeight += 6; // Título pre-cuenta
            calcHeight += 12; // Fecha, Mesa, Cliente
            calcHeight += 7; // Encabezados columnas

            items.forEach((elem: any) => {
                const pNom = (elem.producto?.nombre || elem.nombre || 'PLATO').toUpperCase();
                const lines = Math.ceil(pNom.length / 22) || 1;
                calcHeight += Math.max(lines * 3.8, 4.5) + 1.5;
            });

            calcHeight += 18; // Total y separadores
            calcHeight += 14; // Pie y margen inferior

            const finalHeight = Math.max(75, Math.ceil(calcHeight));

            const doc = new jsPDF({
                orientation: 'portrait',
                unit: 'mm',
                format: [80, finalHeight]
            });

            let y = 6;
            const centerX = 40;

            // Logo centrado si existe
            if (base64Logo) {
                doc.addImage(base64Logo, 'PNG', 28, y, 24, 24);
                y += 26;
            }

            // Encabezado empresa
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(11);
            const nombreLines = doc.splitTextToSize(nombreEmpresa, 70);
            nombreLines.forEach((line: string) => {
                doc.text(line, centerX, y, { align: 'center' });
                y += 4.5;
            });

            doc.setFont('helvetica', 'normal');
            doc.setFontSize(8);
            if (rucEmpresa) {
                doc.text('RUC: ' + rucEmpresa, centerX, y, { align: 'center' });
                y += 3.5;
            }
            if (direccionEmpresa) {
                const dirLines = doc.splitTextToSize(direccionEmpresa, 70);
                dirLines.forEach((line: string) => {
                    doc.text(line, centerX, y, { align: 'center' });
                    y += 3.5;
                });
            }
            if (celularEmpresa) {
                doc.text('TEL: ' + celularEmpresa, centerX, y, { align: 'center' });
                y += 3.5;
            }

            y += 1;
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(9.5);
            doc.text('PRE-CUENTA / TICKET', centerX, y, { align: 'center' });
            y += 2;
            doc.setLineWidth(0.3);
            doc.line(5, y, 75, y);
            y += 3.5;

            // Datos del pedido
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(8);
            const fechaStr = this.formatFechaPeruTicket(new Date());
            doc.text('Fecha: ' + fechaStr, 5, y);
            y += 3.5;

            doc.setFont('helvetica', 'bold');
            const numMesaVal = ticketData.mesa != null ? ticketData.mesa : this.mesaSeleccionada?.numero || '0';
            if (numMesaVal == '0') {
                doc.text('Cliente: ' + (ticketData.cliente || this.NuevoPedido?.cliente || 'Delivery / Llevar'), 5, y);
            } else {
                doc.text('Mesa: ' + numMesaVal + (ticketData.cliente ? ` - ${ticketData.cliente}` : ''), 5, y);
            }
            y += 2;
            doc.setLineWidth(0.3);
            doc.line(5, y, 75, y);
            y += 3.5;

            // Cabecera de columnas
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(8.5);
            doc.text('CANT', 5, y);
            doc.text('DESCRIPCIÓN', 16, y);
            doc.text('TOTAL', 75, y, { align: 'right' });
            y += 1.5;
            doc.setLineWidth(0.2);
            doc.line(5, y, 75, y);
            y += 3.5;

            // Platos
            let totalCalculado = 0;
            items.forEach((element: any) => {
                const cant = Number(element.cantidad) || 1;
                const prodNombre = (element.producto?.nombre || element.nombre || 'PLATO').toUpperCase();
                const pUnit = element.precioU != null ? Number(element.precioU) : Number(element.preciounitario) || 0;
                const subtotal = element.total != null ? Number(element.total) : cant * pUnit;
                totalCalculado += subtotal;

                // Cantidad
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(9.5);
                doc.text(`${cant}`, 5, y);

                // Nombre envuelto (nunca choca con cantidad ni con importe)
                doc.setFont('helvetica', 'normal');
                doc.setFontSize(8.5);
                const nameLines = doc.splitTextToSize(prodNombre, 43);
                nameLines.forEach((line: string, idx: number) => {
                    doc.text(line, 16, y + idx * 3.8);
                });

                // Importe
                doc.text(`S/${subtotal.toFixed(2)}`, 75, y, { align: 'right' });

                y += Math.max(nameLines.length * 3.8, 4) + 1.5;
            });

            // Total
            doc.setLineWidth(0.3);
            doc.line(5, y, 75, y);
            y += 4.5;

            const finalTotal = ticketData.total != null ? Number(ticketData.total) : totalCalculado;
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(12.5);
            doc.text('TOTAL: S/' + finalTotal.toFixed(2), 75, y, { align: 'right' });
            y += 5.5;

            doc.setLineWidth(0.3);
            doc.line(5, y, 75, y);
            y += 4;

            // Pie
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(8);
            doc.text('¡Gracias por su visita!', centerX, y, { align: 'center' });
            y += 3.5;
            doc.setFontSize(7);
            doc.text('Documento de control interno', centerX, y, { align: 'center' });

            const pdfBlob = doc.output('blob');
            const targetMesa = ticketData.mesa ? (String(ticketData.mesa) === '0' ? 'Delivery' : `Mesa_${ticketData.mesa}`) : 'Caja';

            this.impresoraService.imprimirEnCaja(pdfBlob, `Precuenta_${targetMesa}`).then((res) => {
                if (res.success) {
                    this.messageService.add({
                        severity: 'success',
                        summary: 'Ticket en Caja',
                        detail: res.message || 'Ticket enviado a la impresora de Caja',
                        life: 3000
                    });
                } else if (res.fallback) {
                    const pdfUrl = URL.createObjectURL(pdfBlob);
                    this.PDFdescargar(pdfUrl, 'Imprimir Ticket');
                }
            }).catch(() => {
                const pdfUrl = URL.createObjectURL(pdfBlob);
                this.PDFdescargar(pdfUrl, 'Imprimir Ticket');
            }).finally(() => {
                this.isLoading = false;
            });
        };

        if (!targetId) {
            const fallback = this.NuevoPedido?.pedidodetalle?.length ? this.NuevoPedido : null;
            if (fallback) {
                renderTicketDoc(fallback);
                return;
            }
            this.messageService.add({
                severity: 'warn',
                summary: 'Atención',
                detail: 'No se encontró un pedido activo para generar el ticket.',
                life: 3000
            });
            this.isLoading = false;
            return;
        }

        this.PedidoService.ShowProductosPdf(targetId, 'ticket').subscribe({
            next: (response) => {
                let pedidoData = response?.data;
                if (!pedidoData || !pedidoData.pedidodetalle || pedidoData.pedidodetalle.length === 0) {
                    const fallback = this.Pedidos.find((p) => p.idpedido == targetId) || this.NuevoPedido;
                    if (fallback && fallback.pedidodetalle && fallback.pedidodetalle.length > 0) {
                        pedidoData = fallback;
                    }
                }

                if (!pedidoData) {
                    this.messageService.add({
                        severity: 'error',
                        summary: 'Error',
                        detail: 'No se encontraron datos del pedido para generar el ticket.',
                        life: 3000
                    });
                    this.isLoading = false;
                    return;
                }

                renderTicketDoc(pedidoData);
            },
            error: (err) => {
                console.error('Error al generar ticket, usando fallback:', err);
                const fallback = this.Pedidos.find((p) => p.idpedido == targetId) || this.NuevoPedido;
                if (fallback && fallback.pedidodetalle && fallback.pedidodetalle.length > 0) {
                    renderTicketDoc(fallback);
                } else {
                    this.messageService.add({
                        severity: 'error',
                        summary: 'Error',
                        detail: 'Error al generar ticket.',
                        life: 3000
                    });
                    this.isLoading = false;
                }
            }
        });
    }

    hideDialogPdf() {
        this.PDF_Dialog = false;
        this.CocinaPdf_Dialog = false;
        this.eliminarPedidoDialog = false;
        this.voucherDialog = false;
        this.qrDialog = false;
    }

    openVoucherDialog() {
        // Check if voucher already exists for this order
        const currentPedido = this.getPedidosDeMesa(this.mesaSeleccionada?.numero, this.pedido_mesa_status, this.mesaSeleccionada)[0];

        if (currentPedido && currentPedido['vales'] && currentPedido['vales'].length > 0) {
            // Voucher exists, download it instead
            this.generatedVoucher = currentPedido['vales'][0];
            this['downloadExistingQR']();
            return;
        }

        // No voucher exists, show dialog to create one
        this.voucherForm.reset();
        this.voucherForm.patchValue({
            descripcion: 'Vale de delivery',
            diasVencimiento: 30
        });
        this.voucherDialog = true;
    }

    hasVoucher(pedido: any): boolean {
        return pedido && pedido['vales'] && pedido['vales'].length > 0;
    }

    hideVoucherDialog() {
        this.voucherDialog = false;
        this.isGeneratingVoucher = false;
    }

    hideQrDialog() {
        this.qrDialog = false;
        this.generatedVoucher = null;
        this.qrCodeSvg = '';
    }

    async generateVoucher() {
        if (this.voucherForm.valid) {
            this.isGeneratingVoucher = true;

            try {
                // Get the current order ID from the selected table
                const currentPedido = this.getPedidosDeMesa(this.mesaSeleccionada?.numero, this.pedido_mesa_status, this.mesaSeleccionada)[0];

                if (!currentPedido || !currentPedido.idpedido) {
                    this.messageService.add({
                        severity: 'error',
                        summary: 'Error',
                        detail: 'No hay un pedido activo para generar el vale',
                        life: 5000
                    });
                    return;
                }

                // Create or find persona for the client
                // let idpersona = 1; // Default persona

                // if (currentPedido.cliente && currentPedido.cliente.trim()) {
                //     // Try to find existing persona or create new one
                //     const personaResult = await this.voucherService.findOrCreatePersonaDni(currentPedido.cliente);
                //     if (personaResult.success && personaResult.data) {
                //         idpersona = personaResult.data.idpersona;
                //     }
                // }

                const formData = this.voucherForm.value;

                // Create voucher
                const result = await this.voucherService.createVoucher(formData.descripcion, currentPedido.idpedido, formData.diasVencimiento);

                if (result.success && result.data) {
                    this.generatedVoucher = result.data;

                    // Generate QR code with voucher data
                    const qrData = JSON.stringify({
                        id: result.data.id,
                        codigo: result.data.codigo,
                        descripcion: result.data.descripcion,
                        estado: result.data.estado,
                        fecha_creacion: result.data.fecha_creacion,
                        fecha_vencimiento: result.data.fecha_vencimiento,
                        idpersona: result.data.idpersona
                    });

                    this.qrCodeSvg = await QRCode.toString(qrData, {
                        type: 'svg',
                        width: 200,
                        margin: 2,
                        color: {
                            dark: '#000000',
                            light: '#FFFFFF'
                        }
                    });

                    this.voucherDialog = false;
                    this.qrDialog = true;

                    this.messageService.add({
                        severity: 'success',
                        summary: 'Éxito',
                        detail: `Vale generado para pedido #${currentPedido.idpedido}`,
                        life: 3000
                    });
                } else {
                    this.messageService.add({
                        severity: 'error',
                        summary: 'Error',
                        detail: 'Error al generar el vale de delivery',
                        life: 5000
                    });
                }
            } catch (error) {
                console.error('Error generating voucher:', error);
                this.messageService.add({
                    severity: 'error',
                    summary: 'Error',
                    detail: 'Error al generar el vale de delivery',
                    life: 5000
                });
            } finally {
                this.isGeneratingVoucher = false;
            }
        } else {
            this.voucherForm.markAllAsTouched();
        }
    }

    private async findOrCreatePersonaByDni(dni: string): Promise<any> {
        try {
            const result = await this.voucherService.findOrCreatePersonaDni(dni);
            if (!result) {
                this.messageService.add({
                    severity: 'error',
                    summary: 'Error',
                    detail: 'No se pudo crear o encontrar la persona con el DNI proporcionado',
                    life: 5000
                });
                return;
            }

            return result;
        } catch (error) {
            console.error('Error in findOrCreatePersonaByDni:', error);
            return null;
        }
    }

    async downloadQR() {
        if (this.qrCodeSvg && this.generatedVoucher) {
            try {
                // Generate QR code as data URL
                const qrDataUrl = await QRCode.toDataURL(this.generatedVoucher.codigo, {
                    width: 200,
                    margin: 2,
                    color: {
                        dark: '#000000',
                        light: '#ffffff'
                    }
                });

                // Create PDF
                const doc = new jsPDF({
                    orientation: 'portrait',
                    unit: 'mm',
                    format: 'a4'
                });

                const pageWidth = doc.internal.pageSize.getWidth();
                const pageHeight = doc.internal.pageSize.getHeight();
                const centerX = pageWidth / 2;
                let y = 20;

                // Title
                doc.setFontSize(20);
                doc.setFont('helvetica', 'bold');
                doc.text('Vale de Delivery', centerX, y, { align: 'center' });
                y += 15;

                // Code
                doc.setFontSize(16);
                doc.setFont('helvetica', 'bold');
                doc.text(`Código: ${this.generatedVoucher.codigo}`, centerX, y, { align: 'center' });
                y += 10;

                // Description
                doc.setFontSize(12);
                doc.setFont('helvetica', 'normal');
                doc.text(this.generatedVoucher.descripcion || '', centerX, y, { align: 'center' });
                y += 15;

                // QR Code
                const qrSize = 80;
                const qrX = centerX - qrSize / 2;
                doc.addImage(qrDataUrl, 'PNG', qrX, y, qrSize, qrSize);
                y += qrSize + 15;

                // Details
                doc.setFontSize(11);
                doc.setFont('helvetica', 'normal');
                const validUntil = new Date(this.generatedVoucher.fecha_vencimiento).toLocaleDateString('es-PE');
                doc.text(`Válido hasta: ${validUntil}`, centerX, y, { align: 'center' });
                y += 8;
                doc.text(`Estado: ${this.generatedVoucher.estado == 1 ? 'Activo' : 'Usado'}`, centerX, y, { align: 'center' });

                // Convert PDF to blob URL
                const pdfBlob = doc.output('blob');
                const pdfUrl = URL.createObjectURL(pdfBlob);
                this.pdfUrl = this.sanitizer.bypassSecurityTrustResourceUrl(pdfUrl);

                // Show PDF dialog
                this.PDF_Dialog = true;

                this.messageService.add({
                    severity: 'success',
                    summary: 'PDF Generado',
                    detail: 'QR generado en PDF correctamente',
                    life: 3000
                });
            } catch (error) {
                console.error('Error generating QR PDF:', error);
                this.messageService.add({
                    severity: 'error',
                    summary: 'Error',
                    detail: 'Error al generar el PDF del QR',
                    life: 3000
                });
            }
        }
    }

    async downloadExistingQR() {
        if (this.generatedVoucher) {
            try {
                // Generate QR code as data URL
                const qrDataUrl = await QRCode.toDataURL(this.generatedVoucher.codigo, {
                    width: 200,
                    margin: 2,
                    color: {
                        dark: '#000000',
                        light: '#ffffff'
                    }
                });

                // Create PDF
                const doc = new jsPDF({
                    orientation: 'portrait',
                    unit: 'mm',
                    format: 'a4'
                });

                const pageWidth = doc.internal.pageSize.getWidth();
                const pageHeight = doc.internal.pageSize.getHeight();
                const centerX = pageWidth / 2;
                let y = 20;

                // Title
                doc.setFontSize(20);
                doc.setFont('helvetica', 'bold');
                doc.text('Vale de Delivery', centerX, y, { align: 'center' });
                y += 15;

                // Code
                doc.setFontSize(16);
                doc.setFont('helvetica', 'bold');
                doc.text(`Código: ${this.generatedVoucher.codigo}`, centerX, y, { align: 'center' });
                y += 10;

                // Description
                doc.setFontSize(12);
                doc.setFont('helvetica', 'normal');
                doc.text(this.generatedVoucher.descripcion || 'Vale de delivery', centerX, y, { align: 'center' });
                y += 15;

                // QR Code
                const qrSize = 80;
                const qrX = centerX - qrSize / 2;
                doc.addImage(qrDataUrl, 'PNG', qrX, y, qrSize, qrSize);
                y += qrSize + 15;

                // Details
                doc.setFontSize(11);
                doc.setFont('helvetica', 'normal');
                const validUntil = new Date(this.generatedVoucher.fecha_vencimiento).toLocaleDateString('es-PE');
                doc.text(`Válido hasta: ${validUntil}`, centerX, y, { align: 'center' });
                y += 8;
                doc.text(`Estado: ${this.generatedVoucher.estado == 1 ? 'Disponible' : 'Usado'}`, centerX, y, { align: 'center' });

                // Convert PDF to blob URL
                const pdfBlob = doc.output('blob');
                const pdfUrl = URL.createObjectURL(pdfBlob);
                this.pdfUrl = this.sanitizer.bypassSecurityTrustResourceUrl(pdfUrl);

                // Show PDF dialog
                this.PDF_Dialog = true;

                this.messageService.add({
                    severity: 'success',
                    summary: 'QR Descargado',
                    detail: 'Vale QR generado correctamente',
                    life: 3000
                });
            } catch (error) {
                console.error('Error generating QR PDF:', error);
                this.messageService.add({
                    severity: 'error',
                    summary: 'Error',
                    detail: 'Error al generar el PDF del QR',
                    life: 3000
                });
            }
        }
    }

    deletepedidoModal() {
        this.eliminarPedidoDialog = true;
        this.motivo = '';
        this.responsable = '';
    }

    moveTableModal() {
        // Load available mesas that are not the current one and are free (estado = 0 in estadomesa)
        this.availableMesas = this.mesas.filter((mesa) => mesa.numero !== this.mesaSeleccionada?.numero && this.estadomesa[mesa.numero]?.value === 0);

        // If there are no available mesas, show a message
        if (this.availableMesas.length === 0) {
            this.messageService.add({
                severity: 'info',
                summary: 'No hay mesas disponibles',
                detail: 'No hay otras mesas disponibles para mover este pedido',
                life: 3000
            });
            return;
        }

        this.moveTableDialog = true;
        this.targetMesa = null;
    }

    moveTable() {
        if (!this.targetMesa) {
            this.messageService.add({
                severity: 'error',
                summary: 'Error',
                detail: 'Por favor seleccione una mesa de destino',
                life: 3000
            });
            return;
        }

        // Check if the target mesa is already occupied
        const targetMesaOccupied = this.Pedidos.some((pedido) => pedido.mesa === this.targetMesa!.numero && pedido.idpedido !== this.NuevoPedido.idpedido);

        if (targetMesaOccupied) {
            this.messageService.add({
                severity: 'error',
                summary: 'Mesa ocupada',
                detail: 'La mesa seleccionada ya está ocupada por otro pedido',
                life: 3000
            });
            return;
        }

        // Update the pedido with the new mesa number
        this.PedidoService.updatePedidoMesa(this.NuevoPedido.idpedido, parseInt(this.targetMesa.numero)).subscribe({
            next: (response) => {
                if (response.success) {
                    // Update the mesa states
                    // Set the current mesa to free (estado = '0')
                    if (this.mesaSeleccionada) {
                        const currentMesa = this.mesas.find((m) => m.numero == this.mesaSeleccionada!.numero);
                        if (currentMesa) {
                            currentMesa.estado = '0';
                            if (this.estadomesa[currentMesa.numero]) {
                                this.estadomesa[currentMesa.numero].value = 0;
                            }
                        }
                    }

                    // Set the target mesa to occupied (estado = '1')
                    this.targetMesa!.estado = '1';
                    if (this.targetMesa && this.estadomesa[this.targetMesa.numero]) {
                        this.estadomesa[this.targetMesa.numero].value = 1;
                    }

                    // Update the pedido's mesa number
                    const pedido = this.Pedidos.find((p) => p.idpedido === this.NuevoPedido.idpedido);
                    if (pedido) {
                        pedido.mesa = this.targetMesa!.numero;
                    }

                    // Update the mesa selection
                    this.mesaSeleccionada = this.targetMesa;

                    // Close the dialog
                    this.moveTableDialog = false;

                    // Refresh the view
                    this.notificarCambioPedidosGlobal(this.targetMesa?.numero);
                    this.cargarMesas();

                    this.messageService.add({
                        severity: 'success',
                        summary: 'Éxito',
                        detail: 'El pedido se ha movido correctamente a la mesa ' + this.targetMesa!.numero,
                        life: 3000
                    });
                } else {
                    this.messageService.add({
                        severity: 'error',
                        summary: 'Error',
                        detail: response.error?.message || 'Error al mover el pedido',
                        life: 3000
                    });
                }
            },
            error: (error) => {
                console.error('Error moving table:', error);
                this.messageService.add({
                    severity: 'error',
                    summary: 'Error',
                    detail: 'Ocurrió un error al mover el pedido: ' + error.message,
                    life: 3000
                });
            }
        });
    }

    formatFechaPeruTicket(dateInput: any): string {
        if (!dateInput) return '';
        const d = new Date(dateInput);
        if (isNaN(d.getTime())) return '';
        const pad = (n: number) => n.toString().padStart(2, '0');
        const dd = pad(d.getDate());
        const mm = pad(d.getMonth() + 1);
        const yyyy = d.getFullYear();
        let hours = d.getHours();
        const minutes = pad(d.getMinutes());
        const ampm = hours >= 12 ? 'PM' : 'AM';
        hours = hours % 12;
        hours = hours ? hours : 12;
        return `${dd}/${mm}/${yyyy}  ${pad(hours)}:${minutes} ${ampm}`;
    }

    generarComandaCocinaPdf(input: { idpedido?: any; mesa: any; cliente?: string | null; created_at?: string; comentario?: string | null; pedidodetalle: any[] }): jsPDF {
        const items = input.pedidodetalle || [];
        const itemsMesa: any[] = [];
        const itemsLlevar: any[] = [];

        items.forEach((item: any) => {
            if (item.lugarpedido === '1' || item.lugarpedido === 1) {
                itemsLlevar.push(item);
            } else {
                itemsMesa.push(item);
            }
        });

        const esDelivery = !input.mesa || input.mesa === '0' || input.mesa === 0;
        const esMixto = !esDelivery && itemsMesa.length > 0 && itemsLlevar.length > 0;

        // Función auxiliar para calcular altura de lista de ítems
        const calcItemsH = (list: any[]) => {
            let h = 0;
            list.forEach((elem: any) => {
                const prodNom = (elem.producto?.nombre || elem.nombre || 'PLATO').toUpperCase();
                const lines = Math.ceil(prodNom.length / 15) || 1;
                h += Math.max(lines * 5.0, 5.5);
                if (elem.toppings && elem.toppings != '0') {
                    const tIds = elem.toppings
                        .toString()
                        .split(',')
                        .map((id: string) => id.trim())
                        .filter((id: string) => id !== '' && id !== '0');
                    h += tIds.length * 4;
                }
                h += 4.5;
            });
            return h;
        };

        // Estimación de altura del badge footer inferior (visible al colgar en riel)
        let badgeH = 14;
        if (esDelivery) {
            badgeH = input.cliente && input.cliente.trim() ? 18 : 15;
        } else if (esMixto) {
            let llevarContentH = 0;
            itemsLlevar.forEach((elem: any) => {
                const nom = (elem.producto?.nombre || elem.nombre || 'PLATO').toUpperCase();
                const lines = Math.ceil(nom.length / 16) || 1;
                llevarContentH += Math.max(lines * 5.2, 5.5) + 1.5;
                if (elem.toppings && elem.toppings != '0') {
                    const tCount = elem.toppings
                        .toString()
                        .split(',')
                        .map((id: string) => id.trim())
                        .filter((id: string) => id !== '' && id !== '0').length;
                    llevarContentH += tCount * 4;
                }
            });
            // Bloque 1 (PEDIDOS PARA LLEVAR grande) + separación corte (8mm) + Bloque 2 (MESA grande 15mm)
            badgeH = (12 + llevarContentH) + 8 + 15;
        } else if (itemsMesa.length === 0 && itemsLlevar.length > 0) {
            badgeH = 16;
        } else {
            badgeH = 14;
        }

        // Estimación dinámica de altura total para formato 80mm
        let calcHeight = 8;
        calcHeight += 4.5; // Título comanda
        calcHeight += 6;   // Fecha y hora grande
        calcHeight += 4;   // Línea divisoria

        if (esMixto) {
            calcHeight += 5 + calcItemsH(itemsMesa);
            calcHeight += 12 + calcItemsH(itemsLlevar);
        } else if (!esDelivery && itemsLlevar.length > 0) {
            calcHeight += 12 + calcItemsH(itemsLlevar);
        } else {
            calcHeight += calcItemsH(items);
        }

        if (input.comentario && input.comentario.trim()) {
            const comLinesCount = Math.ceil(input.comentario.trim().length / 38) || 1;
            calcHeight += 6 + comLinesCount * 3.8 + 4;
        }

        calcHeight += 6; // Total de platos
        calcHeight += badgeH; // Badge destacado MESA / LLEVAR AL FINALIZAR EL PAPEL
        calcHeight += 12; // Fin de comanda y margen de corte
        const finalHeight = Math.max(125, Math.ceil(calcHeight));

        const doc = new jsPDF({
            orientation: 'portrait',
            unit: 'mm',
            format: [80, finalHeight]
        });

        const centerX = 40;
        let y = 8; // Margen superior para pinza/riel de comanda

        // Título superior
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10.5);
        doc.text('*** COMANDA DE COCINA ***', centerX, y, { align: 'center' });
        y += 4.5;

        // Fecha y hora en grande y destacado
        const fechaStr = this.formatFechaPeruTicket(new Date());
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(12.5);
        doc.text(fechaStr, centerX, y, { align: 'center' });
        y += 4.5;

        // Línea divisoria principal
        doc.setLineWidth(0.4);
        doc.line(5, y, 75, y);
        y += 4;

        // Función para renderizar filas de platos (plato grande, con precio a la derecha, sin cabecera)
        const renderItemList = (list: any[]) => {
            list.forEach((elem: any) => {
                const cant = elem.cantidad || 1;
                const prodNom = (elem.producto?.nombre || elem.nombre || 'PLATO').toUpperCase();
                const pUnit = elem.precioU != null ? Number(elem.precioU) : (elem.preciounitario != null ? Number(elem.preciounitario) : (elem.producto?.precio != null ? Number(elem.producto.precio) : 0));
                const precioStr = `S/${pUnit.toFixed(2)}`;

                // Cantidad en negrita destacada (izquierda)
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(13.5);
                doc.text(`${cant}x`, 5, y + 0.5);

                // Precio unitario a la derecha en negrita
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(11);
                doc.text(precioStr, 75, y + 0.5, { align: 'right' });

                // Nombre del plato en grande y negrita (entre 15mm y 57mm para no solapar con el precio)
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(12);
                const nameLines = doc.splitTextToSize(prodNom, 42);
                nameLines.forEach((nLine: string, idx: number) => {
                    doc.text(nLine, 15, y + idx * 4.8);
                });

                y += Math.max(nameLines.length * 4.8, 5.2);

                // Toppings / Modificadores
                if (elem.toppings && elem.toppings != '0') {
                    const tIds = elem.toppings
                        .toString()
                        .split(',')
                        .map((id: string) => id.trim())
                        .filter((id: string) => id !== '' && id !== '0');
                    tIds.forEach((tid: string) => {
                        const topping = this.multiselectToppings.find((t: any) => t.idtoppings == tid);
                        if (topping) {
                            const nom = topping.nombre.trim().toUpperCase();
                            const esSin = nom.startsWith('SIN ') || nom.startsWith('NO ');
                            const esExtra = nom.startsWith('CON ') || nom.includes('EXTRA') || nom.includes('DOBLE');
                            let prefix = '  [*] ';
                            if (esSin) prefix = '  [-] ';
                            else if (esExtra) prefix = '  [+] ';

                            doc.setFont('helvetica', esSin ? 'bold' : 'normal');
                            doc.setFontSize(9.5);
                            doc.text(`${prefix}${nom}`, 15, y);
                            y += 4;
                        }
                    });
                }

                // Línea divisoria suave punteada entre platos
                y += 1;
                doc.setLineWidth(0.15);
                doc.setLineDashPattern([1, 1], 0);
                doc.line(5, y, 75, y);
                doc.setLineDashPattern([], 0);
                y += 3.5;
            });
        };

        // Renderizado por sección
        if (esMixto) {
            // Sección Salón
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(9);
            doc.text('>> SALÓN / MESA (SERVIR EN LOZA)', 5, y);
            y += 4;
            renderItemList(itemsMesa);

            // Sección Llevar con barra destacada de fondo negro y margen seguro para no tapar el plato
            y += 2;
            doc.setFillColor(30, 30, 30);
            doc.roundedRect(5, y, 70, 5.5, 1, 1, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(8.5);
            doc.text('>> PARA LLEVAR (EMPACAR EN TÁPER)', centerX, y + 3.8, { align: 'center' });
            doc.setTextColor(0, 0, 0);
            y += 10.5;
            renderItemList(itemsLlevar);
        } else if (!esDelivery && itemsLlevar.length > 0) {
            doc.setFillColor(30, 30, 30);
            doc.roundedRect(5, y, 70, 5.5, 1, 1, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(8.5);
            doc.text('>> PARA LLEVAR (EMPACAR EN TÁPER)', centerX, y + 3.8, { align: 'center' });
            doc.setTextColor(0, 0, 0);
            y += 10.5;
            renderItemList(itemsLlevar);
        } else {
            renderItemList(items);
        }

        // Observaciones / Comentario de cocina
        if (input.comentario && input.comentario.trim()) {
            const com = input.comentario.trim();
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(8);
            const comLines = doc.splitTextToSize(com, 64);
            const boxH = 6 + comLines.length * 3.8;

            doc.setLineWidth(0.35);
            doc.setLineDashPattern([], 0);
            doc.roundedRect(5, y, 70, boxH, 1.5, 1.5, 'S');

            doc.setFont('helvetica', 'bold');
            doc.setFontSize(8.5);
            doc.text('OBSERVACIONES / NOTA COCINA:', 7, y + 4);

            let comY = y + 7.8;
            comLines.forEach((cl: string) => {
                if (cl.includes('NOTA COCINA') || cl.includes('⚠️')) {
                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(8.5);
                } else {
                    doc.setFont('helvetica', 'normal');
                    doc.setFontSize(8);
                }
                doc.text(cl, 7, comY);
                comY += 3.8;
            });
            y += boxH + 3.5;
        }

        // Conteo total
        const totalPlatos = items.reduce((acc: number, item: any) => acc + (Number(item.cantidad) || 0), 0);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9);
        doc.text(`TOTAL PLATOS: ${totalPlatos}`, 5, y);
        y += 4.5;

        // Línea divisoria antes del badge final
        doc.setLineWidth(0.4);
        doc.line(5, y, 75, y);
        y += 3;

        // ═══════════════════════════════════════════════════════════════
        // BADGE GIGANTE AL FINALIZAR EL PAPEL (VISIBLE AL COLGAR EN RIEL)
        // ═══════════════════════════════════════════════════════════════
        doc.setLineWidth(0.8);
        doc.setDrawColor(0, 0, 0);

        if (esDelivery) {
            doc.roundedRect(5, y, 70, badgeH, 2.5, 2.5, 'S');
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(13);
            doc.text('PARA LLEVAR / DELIVERY', centerX, y + 6, { align: 'center' });
            if (input.cliente && input.cliente.trim()) {
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(9);
                doc.text(`Cliente: ${input.cliente.trim()}`, centerX, y + 11.5, { align: 'center' });
            }
            y += badgeH + 4;
        } else if (esMixto) {
            // ── PEDIDO MIXTO PARTIDO EN DOS: 1) MESA X (sin pedidos) + separación + 2) PEDIDOS PARA LLEVAR (debajo de la mesa, grande con detalle) ──
            // Parte 1: Recuadro MESA grande SIN mostrar los pedidos
            const mesaBoxH = 15;
            doc.setLineWidth(0.8);
            doc.roundedRect(5, y, 70, mesaBoxH, 2.5, 2.5, 'S');
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(20);
            doc.text(`MESA  ${input.mesa}`, centerX, y + 10, { align: 'center' });

            // Separación visible para partir/cortar en dos
            y += mesaBoxH + 4;
            doc.setLineWidth(0.35);
            doc.setLineDashPattern([2, 1.5], 0);
            doc.line(5, y, 75, y);
            doc.setLineDashPattern([], 0);
            y += 4;

            // Parte 2 (debajo de la mesa): Recuadro PEDIDOS PARA LLEVAR en grande con su detalle
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(11.5);

            const llevarRenderItems = itemsLlevar.map((elem: any) => {
                const cant = elem.cantidad || 1;
                const prodNom = (elem.producto?.nombre || elem.nombre || 'PLATO').toUpperCase();
                const nameLines = doc.splitTextToSize(prodNom, 52);
                const toppingNames: string[] = [];
                if (elem.toppings && elem.toppings != '0') {
                    elem.toppings
                        .toString()
                        .split(',')
                        .map((id: string) => id.trim())
                        .filter((id: string) => id !== '' && id !== '0')
                        .forEach((tid: string) => {
                            const topping = this.multiselectToppings.find((t: any) => t.idtoppings == tid);
                            if (topping) toppingNames.push(topping.nombre.trim().toUpperCase());
                        });
                }
                return { cant, nameLines, toppingNames };
            });

            let llevarContentH = 0;
            llevarRenderItems.forEach((item) => {
                llevarContentH += Math.max(item.nameLines.length * 5.0, 5.4) + 1.5;
                llevarContentH += item.toppingNames.length * 4.0;
            });

            const llevarBoxH = 11.5 + llevarContentH + 2;

            doc.setLineWidth(0.8);
            doc.roundedRect(5, y, 70, llevarBoxH, 2.5, 2.5, 'S');
            doc.setFillColor(20, 20, 20);
            doc.roundedRect(5, y, 70, 7.5, 2, 2, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(12.5);
            doc.text('PEDIDOS PARA LLEVAR', centerX, y + 5.2, { align: 'center' });
            doc.setTextColor(0, 0, 0);

            let currItemY = y + 12.2;
            llevarRenderItems.forEach((item) => {
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(12.5);
                doc.text(`${item.cant}x`, 8, currItemY);

                doc.setFont('helvetica', 'bold');
                doc.setFontSize(11.5);
                item.nameLines.forEach((line: string, idx: number) => {
                    doc.text(line, 18, currItemY + idx * 5.0);
                });

                currItemY += Math.max(item.nameLines.length * 5.0, 5.4);

                if (item.toppingNames.length > 0) {
                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(9);
                    item.toppingNames.forEach((tName) => {
                        doc.text(`* ${tName}`, 18, currItemY);
                        currItemY += 4.0;
                    });
                }
                currItemY += 1.5;
            });

            y += llevarBoxH + 4;
        } else if (itemsMesa.length === 0 && itemsLlevar.length > 0) {
            // Mesa pero todo el pedido es para llevar
            doc.roundedRect(5, y, 70, badgeH, 2.5, 2.5, 'S');
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(15);
            doc.text(`MESA  ${input.mesa}`, centerX, y + 6, { align: 'center' });

            doc.setFont('helvetica', 'bold');
            doc.setFontSize(9);
            doc.text('TODO PARA LLEVAR (TÁPER)', centerX, y + 12, { align: 'center' });
            y += badgeH + 4;
        } else {
            // 100% Salón
            doc.roundedRect(5, y, 70, badgeH, 2.5, 2.5, 'S');
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(20);
            doc.text(`MESA  ${input.mesa}`, centerX, y + 9.5, { align: 'center' });
            y += badgeH + 4;
        }

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.text('*** FIN COMANDA ***', centerX, y, { align: 'center' });

        return doc;
    }

    generateCocinaPDF(pedido: any) {
        this.isLoading = true;
        let targetId = pedido?.idpedido || this.NuevoPedido?.idpedido;
        if (!targetId && this.mesaSeleccionada) {
            const found = this.Pedidos.find((p) => String(p.mesa).trim() === String(this.mesaSeleccionada?.numero).trim());
            if (found) targetId = found.idpedido;
        }

        const renderCocinaDoc = (dataCocina: any) => {
            const mesaValue = dataCocina?.mesa !== undefined && dataCocina?.mesa !== null && dataCocina?.mesa !== '' ? dataCocina.mesa : pedido?.mesa !== undefined && pedido?.mesa !== null ? pedido.mesa : this.mesaSeleccionada?.numero;

            const doc = this.generarComandaCocinaPdf({
                idpedido: dataCocina?.idpedido || targetId,
                mesa: mesaValue,
                cliente: dataCocina?.cliente || pedido?.cliente || this.NuevoPedido?.cliente,
                created_at: dataCocina?.created_at || pedido?.created_at,
                comentario: dataCocina?.comentario || pedido?.comentario || this.NuevoPedido?.comentario,
                pedidodetalle: dataCocina?.pedidodetalle && dataCocina.pedidodetalle.length > 0 ? dataCocina.pedidodetalle : pedido?.pedidodetalle || []
            });
            const pdfBlob = doc.output('blob');
            const targetMesa = mesaValue ? (String(mesaValue) === '0' ? 'Delivery' : `Mesa_${mesaValue}`) : 'Cocina';

            this.impresoraService.imprimirEnCocina(pdfBlob, `Comanda_${targetMesa}`).then((res) => {
                if (res.success) {
                    this.messageService.add({
                        severity: 'success',
                        summary: 'Comanda en Cocina',
                        detail: res.message || 'Comanda enviada a la impresora de Cocina',
                        life: 3000
                    });
                } else if (res.fallback) {
                    const pdfUrl = URL.createObjectURL(pdfBlob);
                    this.PDFdescargar(pdfUrl, 'Imprimir Comanda Cocina');
                }
            }).catch(() => {
                const pdfUrl = URL.createObjectURL(pdfBlob);
                this.PDFdescargar(pdfUrl, 'Imprimir Comanda Cocina');
            }).finally(() => {
                this.isLoading = false;
            });
        };

        if (!targetId) {
            const fallback = this.NuevoPedido?.pedidodetalle?.length ? this.NuevoPedido : null;
            if (fallback) {
                renderCocinaDoc(fallback);
                return;
            }
            this.messageService.add({
                severity: 'warn',
                summary: 'Atención',
                detail: 'No se encontró un pedido activo para enviar a cocina.',
                life: 3000
            });
            this.isLoading = false;
            return;
        }

        this.PedidoService.ShowProductosPdf(targetId, 'cocina').subscribe({
            next: (response: any) => {
                let dataCocina = response?.data;
                if (!dataCocina || !dataCocina.pedidodetalle || dataCocina.pedidodetalle.length === 0) {
                    const fallback = this.Pedidos.find((p) => p.idpedido == targetId) || this.NuevoPedido;
                    if (fallback && fallback.pedidodetalle && fallback.pedidodetalle.length > 0) {
                        dataCocina = fallback;
                    }
                }

                if (!dataCocina) {
                    this.messageService.add({
                        severity: 'error',
                        summary: 'Error',
                        detail: 'No se encontraron datos de platos para cocina.',
                        life: 3000
                    });
                    this.isLoading = false;
                    return;
                }

                renderCocinaDoc(dataCocina);
            },
            error: (err: any) => {
                console.error('Error al generar comanda de cocina, usando fallback:', err);
                const fallback = this.Pedidos.find((p) => p.idpedido == targetId) || this.NuevoPedido;
                if (fallback && fallback.pedidodetalle && fallback.pedidodetalle.length > 0) {
                    renderCocinaDoc(fallback);
                } else {
                    this.messageService.add({
                        severity: 'error',
                        summary: 'Error',
                        detail: 'Error al generar comanda de cocina.',
                        life: 3000
                    });
                    this.isLoading = false;
                }
            }
        });
    }
    PDFdescargar(pdf: string, header?: string) {
        if (header) {
            this.pdfModalHeader = header;
        }
        this.PDF_Dialog = true;
        this.pdfUrl = this.sanitizer.bypassSecurityTrustResourceUrl(pdf);
    }

    PDFCocinadescargar(pdf: string) {
        this.CocinaPdf_Dialog = true;
        this.pdfUrl = this.sanitizer.bypassSecurityTrustResourceUrl(pdf);
    }

    hydrateNuevoPedido(numMesa: any, statuspedido: boolean, mesaSeleccionada: any) {
        if (!this.Pedidos || !statuspedido) return;

        let status_array: Pedido[] = [];
        if (numMesa == '0') {
            status_array = this.Pedidos.filter((p) => p.idpedido == mesaSeleccionada.idpedido);
        } else {
            status_array = this.Pedidos.filter((p) => String(p.mesa).trim() === String(numMesa).trim());
        }

        if (status_array.length != 0) {
            const pedidoActual = status_array[0];
            // Si por contingencia hubiera más de 1 pedido activo para la misma mesa, consolidar todos los detalles
            let detalles: any[] = [];
            status_array.forEach((p: any) => {
                if (p.pedidodetalle && p.pedidodetalle.length > 0) {
                    detalles.push(...p.pedidodetalle);
                }
            });
            const sumaTotal = status_array.reduce((sum: number, p: any) => sum + (Number(p.total) || 0), 0);

            this.NuevoPedido = {
                idpedido: pedidoActual.idpedido || 0,
                lugarpedido: undefined,
                pedido_estado: undefined,
                nombre: undefined,
                cantidad: detalles.length,
                descripcion: '',
                estado: false,
                lugar: '',
                preciounitario: 0,
                total: sumaTotal || Number(pedidoActual.total) || 0,
                descuento: Number(pedidoActual.descuento) || 0,
                comentario: pedidoActual.comentario || '',
                pedidodetalle: detalles.map((det: any) => ({
                    idpedidodetalle: det.idpedidodetalle || 0,
                    idpedido: det.idpedido || pedidoActual.idpedido || 0,
                    nombre: det.producto?.nombre || det.nombre || 'PLATO',
                    idproducto: det.idproducto || 0,
                    preciounitario: det.precioU != null ? Number(det.precioU) : Number(det.preciounitario) || 0,
                    cantidad: Number(det.cantidad) || 1,
                    descripcion: det.descripcion || '',
                    total: det.total != null ? Number(det.total) : (Number(det.cantidad) || 1) * (Number(det.precioU) || 0),
                    estado: det.estado || false,
                    lugarpedido: det.lugarpedido || '',
                    comentario: det.comentario || '',
                    idtoppings: det.toppings
                        ? det.toppings
                              .toString()
                              .split(',')
                              .filter((t: string) => t && t !== '0')
                        : [],
                    id_created_at: undefined,
                    pedido_estado: undefined,
                    producto: det.producto
                })),
                visa: Number(pedidoActual.visa) || 0,
                yape: Number(pedidoActual.yape) || 0,
                plin: Number(pedidoActual.plin) || 0,
                efectivo: Number(pedidoActual.efectivo) || 0,
                cliente: (pedidoActual as any).cliente || '',
                idmozo: pedidoActual.persona == null ? (pedidoActual as any).idmozo || null : pedidoActual.persona.idpersona,
                fecha: pedidoActual.fecha ? String(pedidoActual.fecha).slice(0, 10) : undefined
            };

            this.comentarios = pedidoActual.comentario || '';
        }
    }

    getPedidosDeMesa(numMesa: any, statuspedido: boolean, mesaSeleccionada: any): Pedido[] {
        var idpedido = 0;
        if (mesaSeleccionada != null) {
            if (mesaSeleccionada.idpedido && mesaSeleccionada.idpedido > 0) {
                idpedido = mesaSeleccionada.idpedido;
            }
        }
        if (this.Pedidos) {
            if (statuspedido == true) {
                if (idpedido > 0) {
                    return this.Pedidos.filter((p) => p.idpedido == mesaSeleccionada.idpedido);
                } else if (numMesa != '0') {
                    return this.Pedidos.filter((p) => String(p.mesa).trim() === String(numMesa).trim());
                }
            } else if (this.mesaSeleccionada) {
                return [];
            }
        }
        return [];
    }
    onlyNumberKey(event: KeyboardEvent) {
        const charCode = event.which ? event.which : event.keyCode;
        // Solo permitir números (0-9)
        if (charCode > 31 && (charCode < 48 || charCode > 57)) {
            event.preventDefault();
        }
    }

    calculateTotalPedidos(numeroMesa: string, pedidoMesaStatus: boolean, mesaSeleccionada: any): any {
        const pedidos = this.getPedidosDeMesa(numeroMesa, pedidoMesaStatus, mesaSeleccionada);
        var total = 0;
        pedidos.forEach((element: any) => {
            element.pedidodetalle.forEach((element2: any) => {
                total += element2.cantidad * element2.precioU;
            });
        });
        // var total= pedidos.reduce((total, pedido) => {
        //     return total + pedido.cantidad * pedido.precioU;
        // }, 0);
        return total;
    }
    LimpiarNuevoPedido(limpiarmesa: any = false): void {
        this.selectedMozo = [];

        if (limpiarmesa == true) {
            Object.values(this.estadomesa).forEach((element: any) => {
                element.value = 0; // Cambia el estado a libre
            });
        }
        this.tipomodal = 'Registrar';
        this.NuevoPedido = {
            idpedido: 0,
            lugarpedido: undefined,
            pedido_estado: undefined,
            nombre: undefined,
            cantidad: 0,
            descripcion: '',
            estado: false,
            lugar: '',
            preciounitario: 0,
            total: 0,
            descuento: 0,
            comentario: '',
            pedidodetalle: [],
            visa: 0,
            yape: 0,
            plin: 0,
            efectivo: 0
        };

        this.voucherForm = this.fb.group({
            descripcion: ['Vale de delivery'],
            diasVencimiento: [30, [Validators.required, Validators.min(1), Validators.max(365)]]
        });
    }

    imprimirpedidodialog(Pedidos: Pedido[]) {
        this.imprimirPedidoDialog = true;
        this.pedidosSeleccionados = [];
    }

    imprimirSeleccionados() {
        const pedidos = this.getPedidosDeMesa(this.mesaSeleccionada?.numero, this.pedido_mesa_status, this.mesaSeleccionada);
        this.pedidosSeleccionados = [];

        pedidos.forEach((pedido) => {
            if (pedido.pedidodetalle) {
                const seleccionados = pedido.pedidodetalle.filter((p: any) => p.seleccionado);
                seleccionados.forEach((sel: any) => {
                    this.pedidosSeleccionados.push({
                        ...sel,
                        created_at: pedido.created_at,
                        mesa: pedido.mesa,
                        comentario: pedido.comentario,
                        idpedido: pedido.idpedido
                    });
                });
            }
        });

        if (this.pedidosSeleccionados.length === 0) {
            this.messageService.add({
                severity: 'warn',
                summary: 'Atención',
                detail: 'Debe seleccionar al menos un producto para imprimir.',
                life: 3000
            });
            return;
        }

        const first = this.pedidosSeleccionados[0];
        const doc = this.generarComandaCocinaPdf({
            idpedido: first?.idpedido || this.NuevoPedido?.idpedido,
            mesa: first?.mesa || this.mesaSeleccionada?.numero,
            cliente: this.NuevoPedido?.cliente,
            created_at: first?.created_at,
            comentario: first?.comentario || this.NuevoPedido?.comentario,
            pedidodetalle: this.pedidosSeleccionados
        });

        const pdfBlob = doc.output('blob');
        const pdfUrl = URL.createObjectURL(pdfBlob);
        this.PDFdescargar(pdfUrl, 'Imprimir Comanda Cocina');
        this.imprimirPedidoDialog = false; // Cerrar el diálogo después de imprimir
    }
    AddKeyPress(e: Event | undefined, buscarPlato: string) {
        e = e || window.event;
        const keyboardEvent = e as KeyboardEvent;
        if (keyboardEvent.keyCode === 13) {
            const q = String(buscarPlato || '').trim();
            if (q && /^\d+$/.test(q)) {
                const exacto = this.catalogoPlatos.find((p) => String(p.numero_carta) === q);
                if (exacto) {
                    this.agregarProducto(exacto, true);
                    this.buscarPlato = '';
                    return false;
                }
            } else if (q && this.platosFiltrados.length === 1) {
                this.agregarProducto(this.platosFiltrados[0], true);
                this.buscarPlato = '';
                return false;
            }
        }
        return true;
    }

    onBuscarPlatoChange(value: string) {
        this.buscarPlato = value;
        if (this.catalogoPlatos.length === 0) {
            this.cargarCatalogoYPopulares();
        }
    }

    quickSearchPlato(term: string) {
        this.buscarPlato = term;
        if (!term) {
            this.categoriaFiltroActiva = 'top';
        }
    }

    AddKeyPressCalculator(e: Event | undefined, buscarPlato: string) {
        e = e || window.event;
        const keyboardEvent = e as KeyboardEvent;
        if (keyboardEvent.keyCode === 13) {
            this.ListarPedidoNumeroCalculadora();
        }
        return true;
    }
    toggleTodos(event: any) {
        let checked = false;
        if (event && event.target && event.target.type === 'checkbox') {
            checked = event.target.checked;
        } else {
            const checkbox = document.getElementById('selectAllItemsBtn') as HTMLInputElement;
            if (checkbox) {
                checkbox.checked = !checkbox.checked;
                checked = checkbox.checked;
            }
        }

        const pedidos = this.getPedidosDeMesa(this.mesaSeleccionada?.numero, this.pedido_mesa_status, this.mesaSeleccionada);
        pedidos.forEach((p) => {
            p.seleccionado = checked;
            if (p.pedidodetalle) {
                p.pedidodetalle.forEach((detalle: any) => (detalle.seleccionado = checked));
            }
        });
    }
    toggleDataTable(op: Popover, event: any, pedidosdetalle: NuevoPedidodetalle) {
        console.log('toggleDataTable', this.NuevoPedido.pedidodetalle);
        const index = this.NuevoPedido.pedidodetalle.findIndex((detalle) => detalle.idpedido === pedidosdetalle.idpedido);
        // this.NuevoPedido.pedidodetalle[index].idtoppings = [{ idtoppings: 0, nombre: '' }]; // Inicializar con un objeto por defecto

        // Fix for potential infinite loop - was: this.isDropdownOpen = this.isDropdownOpen;
        this.isDropdownOpen = !this.isDropdownOpen;
        op.toggle(event);
        this.cargarToppingsSeleccionados(pedidosdetalle);
    }
    onProductSelect(op: Popover, event: any) {
        op.hide();
        this.messageService.add({ severity: 'info', summary: 'Product Selected', detail: event?.data.name, life: 3000 });
    }

    // =============================================
    // COMPROBANTE (BOLETA / FACTURA) METHODS
    // =============================================
    abrirComprobanteModal(tipo: '01' | '03') {
        this.tipoComprobante = tipo;
        this.documentoBusqueda = '';
        this.buscandoCliente = false;
        this.clienteEncontrado = null;
        this.mostrarFormNuevoCliente = false;
        this.whatsappNumero = '';
        this.whatsappComprobanteActual = null;
        this.nuevoCliente = { tipo_doc: tipo === '01' ? '6' : '1', num_doc: '', razon_social: '', direccion: '', celular: '' };
        this.emitiendo = false;
        this.comprobanteDialog = true;
    }

    seleccionarTipoComprobante(tipo: '01' | '03') {
        this.tipoComprobante = tipo;
        this.clienteEncontrado = null;
        this.documentoBusqueda = '';
        this.buscandoCliente = false;
        this.whatsappNumero = '';
        this.whatsappComprobanteActual = null;
        this.mostrarFormNuevoCliente = false;
        this.nuevoCliente.tipo_doc = tipo === '01' ? '6' : '1';
        this.nuevoCliente.celular = '';
    }

    seleccionarClientesVarios() {
        this.tipoComprobante = '03';
        this.documentoBusqueda = '00000000';
        this.buscandoCliente = false;
        this.mostrarFormNuevoCliente = false;
        this.whatsappNumero = '';
        this.whatsappComprobanteActual = null;
        this.clienteEncontrado = {
            tipo_doc: '0',
            num_doc: '00000000',
            razon_social: 'CLIENTES VARIOS',
            direccion: '',
            celular: ''
        };
    }

    cambiarFormatoVistaPdf(formato: 'ticket' | 'a4') {
        this.formatoComprobante = formato;
        const targetUrl = formato === 'a4' ? this.archivosComprobante?.pdf_a4 : this.archivosComprobante?.pdf_ticket;
        if (targetUrl) {
            this.http.get(targetUrl, { responseType: 'blob' }).subscribe({
                next: (blob) => {
                    const blobUrl = URL.createObjectURL(blob);
                    this.pdfUrl = this.sanitizer.bypassSecurityTrustResourceUrl(blobUrl);
                }
            });
        }
    }

    async buscarClienteComprobante() {
        if (this.buscandoCliente) return;

        const numDoc = (this.documentoBusqueda || '').trim();
        if (!numDoc) {
            this.messageService.add({ severity: 'warn', summary: 'Aviso', detail: 'Ingrese un número de documento', life: 3000 });
            return;
        }

        // Si ya está seleccionado este mismo documento y cliente, no re-consultar
        if (this.clienteEncontrado && this.clienteEncontrado.num_doc === numDoc) {
            this.messageService.add({ severity: 'info', summary: 'Información', detail: 'El cliente ya se encuentra seleccionado', life: 2500 });
            return;
        }

        this.buscandoCliente = true;

        try {
            // 1. Buscar en Supabase: persona con deleted IS NULL
            const { data, error } = await this.supabaseService.client.from('persona').select('*').is('deleted', null).eq('numerodoc', numDoc).maybeSingle();

            if (error) {
                console.warn('Error buscando en Supabase:', error);
            }

            if (data) {
                const sunatTipoDoc = this.tipoComprobante === '01' ? '6' : Number(data.tipodoc) === 2 ? '6' : '1';
                this.clienteEncontrado = {
                    num_doc: data.numerodoc,
                    razon_social: `${data.nombres} ${data.apellidopat || ''} ${data.apellidomat || ''}`.trim(),
                    direccion: data.direccion || '',
                    celular: data.celular || '',
                    tipo_doc: sunatTipoDoc,
                    idpersona: data.idpersona
                };
                this.whatsappNumero = data.celular || '';
                this.mostrarFormNuevoCliente = false;
                this.buscandoCliente = false;
                return;
            }
        } catch (error) {
            console.error('Error buscando cliente en Supabase:', error);
        }

        // 2. Si no está en Supabase, consultar a sunat-api (/api/consultar-documento/{numDoc})
        this.http.get<any>(`${environment.sunatApiUrl}/api/consultar-documento/${encodeURIComponent(numDoc)}`).subscribe({
            next: (res) => {
                this.buscandoCliente = false;
                if (res?.success && res?.data) {
                    this.nuevoCliente = {
                        tipo_doc: res.data.tipo_doc || (this.tipoComprobante === '01' ? '6' : '1'),
                        num_doc: res.data.num_doc || numDoc,
                        razon_social: res.data.razon_social || '',
                        direccion: res.data.direccion || '',
                        celular: ''
                    };
                    this.clienteEncontrado = null;
                    this.mostrarFormNuevoCliente = true;
                    this.messageService.add({
                        severity: 'info',
                        summary: 'Datos encontrados en Padrón',
                        detail: 'Verifique los datos autocompletados y haga clic en Guardar y Seleccionar.',
                        life: 4000
                    });
                } else {
                    this.abrirFormRegistroManual(numDoc);
                }
            },
            error: () => {
                this.buscandoCliente = false;
                this.abrirFormRegistroManual(numDoc);
            }
        });
    }

    private abrirFormRegistroManual(numDoc: string) {
        this.clienteEncontrado = null;
        this.nuevoCliente.num_doc = numDoc;
        this.nuevoCliente.razon_social = '';
        this.nuevoCliente.direccion = '';
        this.nuevoCliente.celular = '';
        this.mostrarFormNuevoCliente = true;
        this.messageService.add({ severity: 'info', summary: 'No encontrado', detail: 'El cliente no está registrado. Complete los datos.', life: 4000 });
    }

    async guardarNuevoCliente() {
        if (!this.nuevoCliente.razon_social) {
            this.messageService.add({ severity: 'warn', summary: 'Aviso', detail: 'Ingrese el nombre o razón social', life: 3000 });
            return;
        }
        if (this.tipoComprobante === '01' && !this.nuevoCliente.direccion) {
            this.messageService.add({ severity: 'warn', summary: 'Aviso', detail: 'La dirección fiscal es obligatoria para Factura', life: 3000 });
            return;
        }

        try {
            // Guardar en Supabase: insertar en persona con tipo=2
            const tipodoc = this.tipoComprobante === '01' ? 2 : 1; // Factura=RUC(2), Boleta=DNI(1)
            const { data, error } = await this.supabaseService.client
                .from('persona')
                .insert({
                    numerodoc: this.nuevoCliente.num_doc,
                    nombres: this.nuevoCliente.razon_social,
                    apellidopat: '',
                    apellidomat: '',
                    direccion: this.nuevoCliente.direccion || '',
                    celular: this.nuevoCliente.celular || '',
                    tipodoc: tipodoc,
                    tipo: 2,
                    idestado: 1
                })
                .select()
                .single();

            if (error) throw error;

            this.clienteEncontrado = {
                num_doc: data.numerodoc,
                razon_social: data.nombres,
                direccion: data.direccion || '',
                celular: data.celular || this.nuevoCliente.celular || '',
                tipo_doc: this.tipoComprobante === '01' ? '6' : '1',
                idpersona: data.idpersona
            };
            this.whatsappNumero = this.clienteEncontrado.celular;
            this.mostrarFormNuevoCliente = false;
            this.messageService.add({ severity: 'success', summary: 'Éxito', detail: 'Cliente registrado correctamente', life: 3000 });
        } catch (error) {
            console.error('Error guardando cliente:', error);
            // Si falla, asignar localmente para poder continuar
            this.clienteEncontrado = { ...this.nuevoCliente };
            this.whatsappNumero = this.nuevoCliente.celular || '';
            this.mostrarFormNuevoCliente = false;
            this.messageService.add({ severity: 'success', summary: 'Cliente asignado', detail: 'Cliente asignado localmente', life: 3000 });
        }
    }

    emitirComprobante() {
        if (!this.clienteEncontrado) {
            this.messageService.add({ severity: 'warn', summary: 'Aviso', detail: 'Debe seleccionar o registrar un cliente primero', life: 3000 });
            return;
        }

        this.emitiendo = true;
        const payload = {
            idpedido: this.NuevoPedido.idpedido,
            tipo_doc: this.tipoComprobante,
            entorno: this.entornoSunat,
            formato: this.formatoComprobante,
            cliente: this.clienteEncontrado
        };

        this.http.post<any>(`${environment.sunatApiUrl}/api/emitir-comprobante-prueba`, payload).subscribe({
            next: (res) => {
                this.emitiendo = false;
                this.comprobanteDialog = false;

                const numComp = res.numero_comprobante || `${res.serie}-${res.correlativo}`;
                const pdfTicketApi = this.supabaseService.normalizarUrlSegura(res.archivos?.pdf_ticket || res.archivos?.pdf || res.pdf);
                const pdfA4Api = this.supabaseService.normalizarUrlSegura(res.archivos?.pdf_a4 || res.archivos?.pdf || res.pdf);
                const xmlApi = this.supabaseService.normalizarUrlSegura(res.archivos?.xml);
                const cdrApi = this.supabaseService.normalizarUrlSegura(res.archivos?.cdr);

                this.archivosComprobante = {
                    pdf: this.formatoComprobante === 'a4' ? pdfA4Api : pdfTicketApi,
                    pdf_ticket: pdfTicketApi,
                    pdf_a4: pdfA4Api,
                    xml: xmlApi,
                    cdr: cdrApi
                };

                this.whatsappComprobanteActual = {
                    numero: numComp,
                    tipo: this.tipoComprobante === '01' ? 'Factura' : 'Boleta',
                    cliente: this.clienteEncontrado?.razon_social || 'Cliente',
                    total: this.NuevoPedido?.total || 0,
                    pdfUrl: pdfTicketApi,
                    pdfA4Url: pdfA4Api,
                    xmlUrl: xmlApi
                };

                if (!this.whatsappNumero && this.clienteEncontrado?.celular) {
                    this.whatsappNumero = this.clienteEncontrado.celular;
                }

                this.messageService.add({
                    severity: 'success',
                    summary: '¡Comprobante Emitido!',
                    detail: res.message || `${this.tipoComprobante === '01' ? 'Factura' : 'Boleta'} enviada correctamente a SUNAT`,
                    life: 5000
                });
                console.log('Respuesta SUNAT:', res);

                // Vincular pedido_id en la tabla ventas
                if (res.venta_id && this.NuevoPedido?.idpedido) {
                    this.supabaseService.client
                        .from('ventas')
                        .update({ pedido_id: this.NuevoPedido.idpedido })
                        .eq('id', res.venta_id)
                        .then();
                }

                // Subida en segundo plano a Supabase Storage (Facturacion) solo actualizando BD si la subida es exitosa
                if (pdfTicketApi) {
                    this.supabaseService.subirComprobanteDesdeUrl(`pdf/${numComp}-ticket.pdf`, pdfTicketApi, 'application/pdf').then((urlSubida) => {
                        if (urlSubida) {
                            if (this.whatsappComprobanteActual && this.whatsappComprobanteActual.numero === numComp) {
                                this.whatsappComprobanteActual.pdfUrl = urlSubida;
                            }
                            if (res.venta_id) {
                                this.supabaseService.client.from('ventas').update({ pdf_path: urlSubida }).eq('id', res.venta_id).then();
                            }
                        }
                    });
                }
                if (pdfA4Api) {
                    this.supabaseService.subirComprobanteDesdeUrl(`pdf/${numComp}-a4.pdf`, pdfA4Api, 'application/pdf').then((urlSubidaA4) => {
                        if (urlSubidaA4 && this.whatsappComprobanteActual && this.whatsappComprobanteActual.numero === numComp) {
                            this.whatsappComprobanteActual.pdfA4Url = urlSubidaA4;
                        }
                    });
                }
                if (xmlApi) {
                    this.supabaseService.subirComprobanteDesdeUrl(`xml/${numComp}.xml`, xmlApi, 'application/xml').then((urlSubidaXml) => {
                        if (urlSubidaXml) {
                            if (this.whatsappComprobanteActual && this.whatsappComprobanteActual.numero === numComp) {
                                this.whatsappComprobanteActual.xmlUrl = urlSubidaXml;
                            }
                            if (res.venta_id) {
                                this.supabaseService.client.from('ventas').update({ xml_path: urlSubidaXml }).eq('id', res.venta_id).then();
                            }
                        }
                    });
                }

                // Abrir modal con el PDF si viene en la respuesta
                const pdfInicial = this.formatoComprobante === 'a4' ? pdfA4Api : pdfTicketApi;
                if (res.success && pdfInicial) {
                    setTimeout(() => {
                        this.http.get(pdfInicial, { responseType: 'blob' }).subscribe({
                            next: (blob) => {
                                const blobUrl = URL.createObjectURL(blob);
                                this.pdfUrl = this.sanitizer.bypassSecurityTrustResourceUrl(blobUrl);
                                this.Comprobante_PDF_Dialog = true;
                            },
                            error: () => {
                                window.open(pdfInicial, '_blank');
                            }
                        });
                    }, 300);
                }
            },
            error: (err) => {
                this.emitiendo = false;
                console.error('Error al emitir comprobante:', err);
                const msg = err?.error?.message || 'Hubo un error al emitir el comprobante. Revise la conexión con SUNAT.';
                this.messageService.add({
                    severity: 'error',
                    summary: 'Error al emitir',
                    detail: msg,
                    life: 6000
                });
            }
        });
    }

    abrirHistorialComprobantes() {
        this.historialComprobantesDialog = true;
        this.cargarHistorialComprobantes();
    }

    cargarHistorialComprobantes() {
        this.cargandoHistorialSunat = true;
        this.http.get<any>(`${environment.sunatApiUrl}/api/comprobantes?limit=50`).subscribe({
            next: (res) => {
                this.cargandoHistorialSunat = false;
                this.listaComprobantesSunat = res?.data || [];
            },
            error: (err) => {
                this.cargandoHistorialSunat = false;
                console.error('Error cargando historial SUNAT:', err);
                this.messageService.add({
                    severity: 'error',
                    summary: 'Error',
                    detail: 'No se pudo cargar el historial de comprobantes.',
                    life: 4000
                });
            }
        });
    }

    private obtenerUrlApiFallback(item: any, formato: 'ticket' | 'a4' = 'ticket'): string {
        const ruc = '20614776928';
        const sufijo = formato === 'a4' ? '' : '-ticket';
        const ruta = `facturacion/pdf/${ruc}-${item.tipo_doc}-${item.serie}-${item.correlativo}${sufijo}.pdf`;
        return `${environment.sunatApiUrl}/api/descargar-archivo?ruta=${encodeURIComponent(ruta)}`;
    }

    verPdfDesdeHistorial(item: any, formato: 'ticket' | 'a4' = 'ticket') {
        const numComp = item.numero_comprobante;
        const apiTicketUrl = this.obtenerUrlApiFallback(item, 'ticket');
        const apiA4Url = this.obtenerUrlApiFallback(item, 'a4');

        const rawTicket = this.supabaseService.normalizarUrlSegura(item.archivos?.pdf_ticket || item.archivos?.pdf) || apiTicketUrl;
        const rawA4 = this.supabaseService.normalizarUrlSegura(item.archivos?.pdf_a4) || apiA4Url;
        const rawXml = this.supabaseService.normalizarUrlSegura(item.archivos?.xml);

        const pdfTicketPreferido = rawTicket.includes('supabase.co') ? apiTicketUrl : rawTicket;
        const pdfA4Preferido = rawA4.includes('supabase.co') ? apiA4Url : rawA4;

        this.archivosComprobante = {
            pdf_ticket: pdfTicketPreferido,
            pdf_a4: pdfA4Preferido,
            xml: rawXml,
            cdr: this.supabaseService.normalizarUrlSegura(item.archivos?.cdr)
        };
        this.formatoComprobante = formato;
        this.whatsappComprobanteActual = {
            numero: item.numero_comprobante,
            tipo: item.tipo_doc === '01' ? 'Factura' : item.tipo_doc === '07' ? 'Nota de Crédito' : 'Boleta',
            cliente: item.cliente_razon_social,
            total: item.mto_imp_venta,
            pdfUrl: pdfTicketPreferido,
            pdfA4Url: pdfA4Preferido,
            xmlUrl: rawXml
        };

        // Subir en segundo plano a Supabase y usar la URL de Supabase solo si la subida tiene éxito
        this.supabaseService.subirComprobanteDesdeUrl(`pdf/${numComp}-ticket.pdf`, pdfTicketPreferido, 'application/pdf').then((urlSubida) => {
            if (urlSubida && this.whatsappComprobanteActual && this.whatsappComprobanteActual.numero === numComp) {
                this.whatsappComprobanteActual.pdfUrl = urlSubida;
            }
        });
        this.supabaseService.subirComprobanteDesdeUrl(`pdf/${numComp}-a4.pdf`, pdfA4Preferido, 'application/pdf').then((urlSubidaA4) => {
            if (urlSubidaA4 && this.whatsappComprobanteActual && this.whatsappComprobanteActual.numero === numComp) {
                this.whatsappComprobanteActual.pdfA4Url = urlSubidaA4;
            }
        });
        if (rawXml && !rawXml.includes('supabase.co')) {
            this.supabaseService.subirComprobanteDesdeUrl(`xml/${numComp}.xml`, rawXml, 'application/xml').then((urlSubidaXml) => {
                if (urlSubidaXml && this.whatsappComprobanteActual && this.whatsappComprobanteActual.numero === numComp) {
                    this.whatsappComprobanteActual.xmlUrl = urlSubidaXml;
                }
            });
        }

        this.whatsappNumero = item.cliente_celular || '';
        if (!this.whatsappNumero && item.cliente_num_doc && item.cliente_num_doc !== '00000000') {
            this.supabaseService.client
                .from('persona')
                .select('celular')
                .eq('numerodoc', String(item.cliente_num_doc).trim())
                .is('deleted', null)
                .maybeSingle()
                .then(({ data }) => {
                    if (data?.celular) {
                        this.whatsappNumero = data.celular;
                    }
                });
        }

        const url = formato === 'ticket' ? pdfTicketPreferido : pdfA4Preferido;
        const fallbackUrl = formato === 'ticket' ? apiTicketUrl : apiA4Url;
        if (!url) return;

        this.http.get(url, { responseType: 'blob' }).subscribe({
            next: (blob) => {
                const blobUrl = URL.createObjectURL(blob);
                this.pdfUrl = this.sanitizer.bypassSecurityTrustResourceUrl(blobUrl);
                this.Comprobante_PDF_Dialog = true;
            },
            error: () => {
                if (url !== fallbackUrl) {
                    this.http.get(fallbackUrl, { responseType: 'blob' }).subscribe({
                        next: (blob) => {
                            const blobUrl = URL.createObjectURL(blob);
                            this.pdfUrl = this.sanitizer.bypassSecurityTrustResourceUrl(blobUrl);
                            this.Comprobante_PDF_Dialog = true;
                        },
                        error: () => window.open(fallbackUrl, '_blank')
                    });
                } else {
                    window.open(fallbackUrl, '_blank');
                }
            }
        });
    }

    abrirWhatsappDesdeHistorial(item: any) {
        const numComp = item.numero_comprobante;
        const apiTicketUrl = this.obtenerUrlApiFallback(item, 'ticket');
        const apiA4Url = this.obtenerUrlApiFallback(item, 'a4');
        const rawTicket = this.supabaseService.normalizarUrlSegura(item.archivos?.pdf_ticket || item.archivos?.pdf) || apiTicketUrl;
        const rawA4 = this.supabaseService.normalizarUrlSegura(item.archivos?.pdf_a4) || apiA4Url;
        const rawXml = this.supabaseService.normalizarUrlSegura(item.archivos?.xml);

        const pdfTicketPreferido = rawTicket.includes('supabase.co') ? apiTicketUrl : rawTicket;
        const pdfA4Preferido = rawA4.includes('supabase.co') ? apiA4Url : rawA4;

        this.whatsappComprobanteActual = {
            numero: item.numero_comprobante,
            tipo: item.tipo_doc === '01' ? 'Factura' : item.tipo_doc === '07' ? 'Nota de Crédito' : 'Boleta',
            cliente: item.cliente_razon_social,
            total: item.mto_imp_venta,
            pdfUrl: pdfTicketPreferido,
            pdfA4Url: pdfA4Preferido,
            xmlUrl: rawXml
        };

        this.supabaseService.subirComprobanteDesdeUrl(`pdf/${numComp}-ticket.pdf`, pdfTicketPreferido, 'application/pdf').then((urlSubida) => {
            if (urlSubida && this.whatsappComprobanteActual && this.whatsappComprobanteActual.numero === numComp) {
                this.whatsappComprobanteActual.pdfUrl = urlSubida;
            }
        });
        this.supabaseService.subirComprobanteDesdeUrl(`pdf/${numComp}-a4.pdf`, pdfA4Preferido, 'application/pdf').then((urlSubidaA4) => {
            if (urlSubidaA4 && this.whatsappComprobanteActual && this.whatsappComprobanteActual.numero === numComp) {
                this.whatsappComprobanteActual.pdfA4Url = urlSubidaA4;
            }
        });
        if (rawXml && !rawXml.includes('supabase.co')) {
            this.supabaseService.subirComprobanteDesdeUrl(`xml/${numComp}.xml`, rawXml, 'application/xml').then((urlSubidaXml) => {
                if (urlSubidaXml && this.whatsappComprobanteActual && this.whatsappComprobanteActual.numero === numComp) {
                    this.whatsappComprobanteActual.xmlUrl = urlSubidaXml;
                }
            });
        }
        this.whatsappNumero = item.cliente_celular || '';
        if (!this.whatsappNumero && item.cliente_num_doc && item.cliente_num_doc !== '00000000') {
            this.supabaseService.client
                .from('persona')
                .select('celular')
                .eq('numerodoc', String(item.cliente_num_doc).trim())
                .is('deleted', null)
                .maybeSingle()
                .then(({ data }) => {
                    if (data?.celular) {
                        this.whatsappNumero = data.celular;
                    }
                });
        }
        this.whatsappDialog = true;
    }

    enviarComprobanteWhatsapp(compParam?: any) {
        const comp = compParam || this.whatsappComprobanteActual;
        if (!comp) {
            this.messageService.add({ severity: 'warn', summary: 'Aviso', detail: 'No hay datos del comprobante para enviar.', life: 3000 });
            return;
        }

        let celular = (this.whatsappNumero || '').trim().replace(/\D/g, '');
        if (celular.startsWith('51') && celular.length === 11) {
            celular = celular.substring(2);
        }

        if (!celular || celular.length !== 9) {
            this.messageService.add({
                severity: 'warn',
                summary: 'Celular inválido',
                detail: 'Ingrese un número de celular de 9 dígitos para enviar por WhatsApp.',
                life: 3500
            });
            return;
        }

        const tipo = comp.tipo || 'Comprobante';
        const numero = comp.numero || '';
        const cliente = comp.cliente || 'Estimado(a) Cliente';
        const total = comp.total ? Number(comp.total).toFixed(2) : '';

        const formatoActual = 'A4';

        // Enviar siempre el PDF en formato A4 por WhatsApp (con respaldo a Ticket si faltara)
        const pdfLink = comp.pdfA4Url || comp.pdfUrl;
        const xmlLink = comp.xmlUrl || '';

        let msg = `¡Hola *${cliente}*! 👋\n`;
        msg += `Gracias por visitarnos en *Cevichería Willy*. 🐟🦐\n\n`;
        msg += `Adjuntamos tu comprobante de pago electrónico:\n`;
        msg += `📋 *${tipo}:* ${numero}\n`;
        if (total) {
            msg += `💰 *Importe Total:* S/ ${total}\n\n`;
        }
        if (pdfLink) {
            msg += `📄 *Descargar / Ver PDF (${formatoActual}):*\n${pdfLink}\n\n`;
        }
        if (xmlLink) {
            msg += `📦 *Descargar XML Oficial SUNAT:*\n${xmlLink}\n\n`;
        }
        msg += `_Comprobante emitido válidamente ante SUNAT._\n`;
        msg += `¡Buen provecho y vuelva pronto! ✨`;

        const urlWa = `https://api.whatsapp.com/send?phone=51${celular}&text=${encodeURIComponent(msg)}`;
        window.open(urlWa, '_blank');

        if (this.whatsappDialog) {
            this.whatsappDialog = false;
        }

        this.messageService.add({
            severity: 'success',
            summary: 'WhatsApp Abierto',
            detail: `Abriendo chat con el número 9${celular.substring(1)}`,
            life: 3500
        });
    }

    anularComprobanteConNotaCredito(item: any) {
        const esBoleta = item.tipo_doc === '03';
        const msgConfirm = esBoleta
            ? `¿Está seguro de anular la Boleta ${item.numero_comprobante} mediante Resumen Diario de Anulación en SUNAT?`
            : `¿Está seguro de anular la Factura ${item.numero_comprobante} mediante una Nota de Crédito FC01 en SUNAT?`;

        if (!confirm(msgConfirm)) {
            return;
        }

        this.anulandoComprobanteId = item.id;
        const endpoint = esBoleta ? `${environment.sunatApiUrl}/api/resumen-diario/anular-boleta` : `${environment.sunatApiUrl}/api/comprobantes/nota-credito`;

        this.http
            .post<any>(endpoint, {
                venta_id: item.id,
                motivo: 'ANULACION DE LA OPERACION'
            })
            .subscribe({
                next: (res) => {
                    this.anulandoComprobanteId = null;
                    this.messageService.add({
                        severity: 'success',
                        summary: esBoleta ? 'Resumen Diario SUNAT' : 'Nota de Crédito Emitida',
                        detail: res.message || 'El comprobante fue anulado correctamente en SUNAT.',
                        life: 5000
                    });
                    this.cargarHistorialComprobantes();
                },
                error: (err) => {
                    this.anulandoComprobanteId = null;
                    const msg = err?.error?.message || 'No se pudo anular el comprobante en SUNAT.';
                    this.messageService.add({
                        severity: 'error',
                        summary: 'Error al anular',
                        detail: msg,
                        life: 6000
                    });
                }
            });
    }

    // ─── Floor Plan Grid Position Maps ────────────────────────────────────────
    // Piso 1 layout (5 cols × 3 rows):
    //  Col:   1       2       3(BAR)  4       5
    //  Row1: Mesa3  Mesa4   [empty] Mesa9   Mesa10
    //  Row2: Mesa2  Mesa5    BAR    Mesa8   Mesa11
    //  Row3: Mesa1  Mesa6   [empty] Mesa7   Mesa12

    private readonly FLOOR1_COL: Record<number, number> = {
        1: 1,
        2: 1,
        3: 1,
        4: 2,
        5: 2,
        6: 2,
        7: 4,
        8: 4,
        9: 4,
        10: 5,
        11: 5,
        12: 5
    };
    private readonly FLOOR1_ROW: Record<number, number> = {
        3: 1,
        4: 1,
        9: 1,
        10: 1,
        2: 2,
        5: 2,
        8: 2,
        11: 2,
        1: 3,
        6: 3,
        7: 3,
        12: 3
    };

    // Piso 2 layout (4 cols × 3 rows):
    //  Col:   1       2       3       4
    //  Row1: Mesa13  Mesa16  Mesa19  Mesa22
    //  Row2: Mesa14  Mesa17  Mesa20  Mesa23
    //  Row3: Mesa15  Mesa18  Mesa21  Mesa24
    private readonly FLOOR2_COL: Record<number, number> = {
        13: 1,
        14: 1,
        15: 1,
        16: 2,
        17: 2,
        18: 2,
        19: 3,
        20: 3,
        21: 3,
        22: 4,
        23: 4,
        24: 4
    };
    private readonly FLOOR2_ROW: Record<number, number> = {
        13: 1,
        16: 1,
        19: 1,
        22: 1,
        14: 2,
        17: 2,
        20: 2,
        23: 2,
        15: 3,
        18: 3,
        21: 3,
        24: 3
    };

    getMesaGridCol(numero: string, piso: string): string {
        const n = parseInt(numero, 10);
        const map = piso === '2' ? this.FLOOR2_COL : this.FLOOR1_COL;
        return (map[n] ?? 'auto').toString();
    }

    getMesaGridRow(numero: string, piso: string): string {
        const n = parseInt(numero, 10);
        const map = piso === '2' ? this.FLOOR2_ROW : this.FLOOR1_ROW;
        return (map[n] ?? 'auto').toString();
    }

    // ─── Integración con el Editor Visual del Plano de Mesas ─────────────────

    getTiempoMesaBound = (numero: string): string => this.getTiempoTranscurrido(numero);

    getTotalMesaBound = (numero: string): string => this.getTotalMesa(numero);

    onPlanoEditModeChange(editing: boolean): void {
        if (editing && (this.mesaSeleccionada || this.pedido_mesa_status)) {
            this.returntoMesas();
        }
        if (editing && typeof window !== 'undefined' && window.innerWidth < 1366) {
            this.isDeliveryCollapsed = true;
        }
        this.cd.detectChanges();
    }

    async onPlanoMesasChanged(): Promise<void> {
        await this.cargarMesas();
        this.cd.detectChanges();
    }
}
