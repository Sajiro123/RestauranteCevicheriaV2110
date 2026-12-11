import { Component, ElementRef, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Subscription, interval } from 'rxjs';
import { ConfirmationService, MessageService } from 'primeng/api';
import { ImportsModule } from '../../imports';
import {
    CATEGORIAS_TAREA,
    CategoriaTarea,
    ChecklistItem,
    PRIORIDADES_TAREA,
    PrioridadTarea,
    REPETICIONES_TAREA,
    RepeticionTarea,
    SituacionTarea,
    Tarea,
    TareaNotificacionConfig,
    TareaService,
    diferenciaDias,
    fechaHoyLima,
    horaAhoraLima,
    situacionTarea,
    sumarDias
} from '../../service/tarea.service';
import {
    guardarVozTareas,
    hablarTarea,
    pedirPermisoNotificaciones,
    permisoNotificacionesNavegador,
    reproducirSonidoTarea,
    vozTareasActiva
} from '../../service/tarea-aviso.util';

type TabTarea = 'pendientes' | 'vencidas' | 'hoy' | 'proximas' | 'sin_fecha' | 'hechas';
type Cuando = 'hoy' | 'manana' | 'semana' | 'sin';

interface GrupoTareas {
    clave: SituacionTarea;
    titulo: string;
    icon: string;
    items: Tarea[];
}

interface FormTarea {
    titulo: string;
    descripcion: string;
    categoria: CategoriaTarea;
    prioridad: PrioridadTarea;
    fecha_limite: string;
    hora_limite: string;
    repeticion: RepeticionTarea;
    responsable: string;
    checklist: ChecklistItem[];
    notificar_whatsapp: boolean;
    notificar_email: boolean;
}

const PESO_PRIORIDAD: Record<PrioridadTarea, number> = { alta: 3, media: 2, baja: 1 };

@Component({
    selector: 'app-tareas',
    standalone: true,
    imports: [CommonModule, FormsModule, ImportsModule],
    templateUrl: './tareas.component.html',
    styleUrls: ['./tareas.component.scss'],
    providers: [MessageService, ConfirmationService]
})
export class TareasComponent implements OnInit, OnDestroy {
    @ViewChild('quickInput') quickInput?: ElementRef<HTMLInputElement>;

    readonly categorias = CATEGORIAS_TAREA;
    readonly prioridades = PRIORIDADES_TAREA;
    readonly repeticiones = REPETICIONES_TAREA;
    readonly horasRapidas = ['08:00', '10:00', '12:00', '15:00', '18:00'];
    readonly cuandoOpciones: Array<{ value: Cuando; label: string }> = [
        { value: 'hoy', label: 'Hoy' },
        { value: 'manana', label: 'Mañana' },
        { value: 'semana', label: 'En 1 semana' },
        { value: 'sin', label: 'Sin fecha' }
    ];
    readonly plantillas: Array<{ titulo: string; categoria: CategoriaTarea; icon: string }> = [
        { titulo: 'Comprar platos', categoria: 'compras', icon: 'pi-shopping-cart' },
        { titulo: 'Comprar vasos y cubiertos', categoria: 'compras', icon: 'pi-shopping-cart' },
        { titulo: 'Arreglar la pared', categoria: 'mantenimiento', icon: 'pi-wrench' },
        { titulo: 'Comprar productos de limpieza', categoria: 'limpieza', icon: 'pi-sparkles' },
        { titulo: 'Pagar luz y agua', categoria: 'administrativo', icon: 'pi-briefcase' }
    ];

    tareas: Tarea[] = [];
    cargando = true;
    modoLocal = false;
    localesPendientes = 0;
    subiendoLocales = false;

    tab: TabTarea = 'pendientes';
    filtroCategoria: CategoriaTarea | 'todas' = 'todas';
    busqueda = '';

    // Captura rápida
    quickTitulo = '';
    quickCuando: Cuando = 'hoy';
    quickCategoria: CategoriaTarea | null = null;
    guardandoRapida = false;

    // Resultado calculado
    grupos: GrupoTareas[] = [];
    contadores = { vencidas: 0, hoy: 0, proximas: 0, sin_fecha: 0, pendientes: 0, hechasSemana: 0 };
    totalVisibles = 0;

    // Avisos
    vozActiva = vozTareasActiva();
    permisoNotif: NotificationPermission | 'unsupported' = permisoNotificacionesNavegador();

    // Avisos al celular (WhatsApp y Correo)
    configCelularVisible = false;
    configCelular: TareaNotificacionConfig = {
        id: 1,
        whatsapp_activo: false,
        whatsapp_telefono: '',
        email_activo: false,
        email_destino: '',
        hora_resumen: '08:30',
        ultimo_resumen_fecha: null
    };
    configTablaFaltante = false;
    guardandoConfig = false;
    probandoWhatsApp = false;
    probandoEmail = false;
    enviandoResumen = false;
    enviandoTareaIds = new Set<number>();

    // Diálogo crear / editar
    dialogVisible = false;
    editando: Tarea | null = null;
    form: FormTarea = this.formVacio();
    nuevoItemTexto = '';
    guardando = false;

    private subs: Subscription[] = [];

    constructor(
        private tareaService: TareaService,
        private messageService: MessageService,
        private confirmationService: ConfirmationService
    ) {}

    ngOnInit(): void {
        this.tareaService.iniciarMonitoreo();
        this.cargarConfigCelular();
        this.subs.push(
            this.tareaService.tareas$.subscribe((lista) => {
                this.tareas = lista;
                this.recalcular();
            }),
            this.tareaService.modoLocal$.subscribe((v) => {
                this.modoLocal = v;
                this.localesPendientes = v ? 0 : this.tareaService.contarLocalesPendientes();
            }),
            this.tareaService.cargado$.subscribe((v) => (this.cargando = !v)),
            // Mantiene al día "Vencida / Hoy" mientras la pantalla está abierta
            interval(30000).subscribe(() => this.recalcular())
        );
    }

    ngOnDestroy(): void {
        this.subs.forEach((s) => s.unsubscribe());
        this.tareaService.detenerMonitoreo();
    }

    // ─────────────────────────────────────────────────────────────
    // Cálculo de vistas
    // ─────────────────────────────────────────────────────────────

    private normalizarTexto(s: string): string {
        return (s || '')
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .trim();
    }

    recalcular(): void {
        const hoy = fechaHoyLima();
        const ahora = horaAhoraLima();
        const q = this.normalizarTexto(this.busqueda);
        const pasaFiltro = (t: Tarea) =>
            (this.filtroCategoria === 'todas' || t.categoria === this.filtroCategoria) &&
            (!q || this.normalizarTexto(`${t.titulo} ${t.descripcion || ''} ${t.responsable || ''}`).includes(q));

        const pendientes = this.tareas.filter((t) => t.estado === 'pendiente');
        const hechas = this.tareas.filter((t) => t.estado === 'hecha');

        const porSituacion: Record<'vencida' | 'hoy' | 'proxima' | 'sin_fecha', Tarea[]> = { vencida: [], hoy: [], proxima: [], sin_fecha: [] };
        const conteo = { vencida: 0, hoy: 0, proxima: 0, sin_fecha: 0 };

        for (const t of pendientes) {
            const s = situacionTarea(t, hoy, ahora) as 'vencida' | 'hoy' | 'proxima' | 'sin_fecha';
            conteo[s]++;
            if (pasaFiltro(t)) porSituacion[s].push(t);
        }
        (Object.keys(porSituacion) as Array<keyof typeof porSituacion>).forEach((k) => porSituacion[k].sort((a, b) => this.comparar(a, b)));

        const hace7 = Date.now() - 7 * 86400000;
        this.contadores = {
            vencidas: conteo.vencida,
            hoy: conteo.hoy,
            proximas: conteo.proxima,
            sin_fecha: conteo.sin_fecha,
            pendientes: pendientes.length,
            hechasSemana: hechas.filter((t) => t.completada_at && new Date(t.completada_at).getTime() >= hace7).length
        };

        const defs: GrupoTareas[] = [
            { clave: 'vencida', titulo: 'Vencidas', icon: 'pi-exclamation-triangle', items: porSituacion.vencida },
            { clave: 'hoy', titulo: 'Para hoy', icon: 'pi-sun', items: porSituacion.hoy },
            { clave: 'proxima', titulo: 'Próximas', icon: 'pi-calendar', items: porSituacion.proxima },
            { clave: 'sin_fecha', titulo: 'Sin fecha', icon: 'pi-inbox', items: porSituacion.sin_fecha }
        ];

        let grupos: GrupoTareas[];
        switch (this.tab) {
            case 'vencidas':
                grupos = defs.filter((g) => g.clave === 'vencida');
                break;
            case 'hoy':
                grupos = defs.filter((g) => g.clave === 'hoy');
                break;
            case 'proximas':
                grupos = defs.filter((g) => g.clave === 'proxima');
                break;
            case 'sin_fecha':
                grupos = defs.filter((g) => g.clave === 'sin_fecha');
                break;
            case 'hechas':
                grupos = [
                    {
                        clave: 'hecha',
                        titulo: 'Completadas recientemente',
                        icon: 'pi-check-circle',
                        items: hechas
                            .filter(pasaFiltro)
                            .sort((a, b) => String(b.completada_at || '').localeCompare(String(a.completada_at || '')))
                            .slice(0, 50)
                    }
                ];
                break;
            default:
                grupos = defs;
        }
        this.grupos = grupos.filter((g) => g.items.length > 0);
        this.totalVisibles = this.grupos.reduce((n, g) => n + g.items.length, 0);
    }

    private comparar(a: Tarea, b: Tarea): number {
        const fa = a.fecha_limite || '9999-12-31';
        const fb = b.fecha_limite || '9999-12-31';
        if (fa !== fb) return fa.localeCompare(fb);
        const ha = a.hora_limite || '99:99';
        const hb = b.hora_limite || '99:99';
        if (ha !== hb) return ha.localeCompare(hb);
        const dp = PESO_PRIORIDAD[b.prioridad] - PESO_PRIORIDAD[a.prioridad];
        if (dp !== 0) return dp;
        return String(b.created_at || '').localeCompare(String(a.created_at || ''));
    }

    cambiarTab(tab: TabTarea): void {
        this.tab = tab;
        this.recalcular();
    }

    trackById(_: number, t: Tarea): number {
        return t.idtarea;
    }

    // ─────────────────────────────────────────────────────────────
    // Presentación
    // ─────────────────────────────────────────────────────────────

    iconoCategoria(c: CategoriaTarea): string {
        return this.categorias.find((x) => x.value === c)?.icon || 'pi-bookmark';
    }

    nombreCategoria(c: CategoriaTarea): string {
        return this.categorias.find((x) => x.value === c)?.label || 'Otro';
    }

    nombreRepeticion(r: RepeticionTarea): string {
        return this.repeticiones.find((x) => x.value === r)?.label || '';
    }

    hechosChecklist(t: Tarea): number {
        return t.checklist.filter((c) => c.hecho).length;
    }

    private formatoFechaCorta(fecha: string): string {
        const [y, m, d] = fecha.split('-').map(Number);
        return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('es-PE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
    }

    etiquetaFecha(t: Tarea): string {
        if (t.estado === 'hecha') {
            if (!t.completada_at) return 'Hecha';
            const f = new Date(t.completada_at).toLocaleString('es-PE', {
                timeZone: 'America/Lima',
                day: 'numeric',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
                hour12: false
            });
            return `Hecha ${f}`;
        }
        if (!t.fecha_limite) return '';
        const hoy = fechaHoyLima();
        const dias = diferenciaDias(t.fecha_limite, hoy);
        const hora = t.hora_limite ? ` ${t.hora_limite}` : '';
        if (dias === 0) {
            return situacionTarea(t) === 'vencida' ? `Hoy${hora} · ya pasó la hora` : `Hoy${hora}`;
        }
        if (dias === 1) return `Mañana${hora}`;
        if (dias === -1) return `Venció ayer${hora}`;
        if (dias < 0) return `Venció hace ${-dias} días`;
        return `${this.formatoFechaCorta(t.fecha_limite)}${hora}`;
    }

    // ─────────────────────────────────────────────────────────────
    // Captura rápida
    // ─────────────────────────────────────────────────────────────

    private adivinarCategoria(titulo: string): CategoriaTarea {
        const t = this.normalizarTexto(titulo);
        if (/\b(arregl|repar|pared|pint|gotera|fuga|cambiar foco|foco|cerrad|instalar|mantenimiento)/.test(t)) return 'mantenimiento';
        if (/\b(limpi|lavar|desinfect|fumig|basura)/.test(t)) return 'limpieza';
        if (/\b(pagar|pago|sunat|factura|banco|deposit|planilla|contador|alquiler|luz|agua|internet)/.test(t)) return 'administrativo';
        if (/\b(compr|surtir|pedir|pedido|reponer|traer)/.test(t)) return 'compras';
        return 'otro';
    }

    usarPlantilla(p: { titulo: string; categoria: CategoriaTarea }): void {
        this.quickTitulo = p.titulo;
        this.quickCategoria = p.categoria;
        setTimeout(() => this.quickInput?.nativeElement.focus(), 0);
    }

    async agregarRapida(): Promise<void> {
        const titulo = this.quickTitulo.trim();
        if (!titulo || this.guardandoRapida) return;
        this.guardandoRapida = true;
        try {
            const hoy = fechaHoyLima();
            const fecha = { hoy, manana: sumarDias(hoy, 1), semana: sumarDias(hoy, 7), sin: null }[this.quickCuando];
            const res = await this.tareaService.crear({
                titulo,
                categoria: this.quickCategoria ?? this.adivinarCategoria(titulo),
                fecha_limite: fecha
            });
            if (res.success) {
                this.quickTitulo = '';
                this.quickCategoria = null;
                this.messageService.add({ severity: 'success', summary: 'Anotado', detail: `"${titulo}" quedó en tu lista.`, life: 2500 });
            } else {
                this.messageService.add({ severity: 'error', summary: 'No se pudo guardar', detail: res.error, life: 5000 });
            }
        } finally {
            this.guardandoRapida = false;
            setTimeout(() => this.quickInput?.nativeElement.focus(), 0);
        }
    }

    // ─────────────────────────────────────────────────────────────
    // Acciones sobre tareas
    // ─────────────────────────────────────────────────────────────

    async toggleHecha(t: Tarea): Promise<void> {
        if (t.estado === 'pendiente') {
            const res = await this.tareaService.completar(t);
            if (!res.success) {
                this.messageService.add({ severity: 'error', summary: 'Error', detail: res.error, life: 4000 });
                return;
            }
            const extra = res.siguiente?.fecha_limite ? ` Próxima: ${this.formatoFechaCorta(res.siguiente.fecha_limite)}.` : '';
            this.messageService.add({ severity: 'success', summary: '¡Hecha!', detail: `${t.titulo}.${extra}`, life: 3000 });
        } else {
            await this.tareaService.reabrir(t.idtarea);
        }
    }

    async toggleItem(t: Tarea, indice: number): Promise<void> {
        const checklist = t.checklist.map((c, i) => (i === indice ? { ...c, hecho: !c.hecho } : c));
        await this.tareaService.actualizar(t.idtarea, { checklist });
    }

    async paraManana(t: Tarea): Promise<void> {
        const res = await this.tareaService.moverAManana(t.idtarea);
        if (res.success) {
            this.messageService.add({ severity: 'info', summary: 'Pospuesta', detail: `"${t.titulo}" pasó para mañana.`, life: 2500 });
        }
    }

    puedePosponer(t: Tarea): boolean {
        const s = situacionTarea(t);
        return t.estado === 'pendiente' && (s === 'vencida' || s === 'hoy');
    }

    confirmarEliminar(t: Tarea): void {
        this.confirmationService.confirm({
            header: 'Eliminar tarea',
            message: `¿Eliminar "${t.titulo}"?`,
            icon: 'pi pi-trash',
            acceptLabel: 'Eliminar',
            rejectLabel: 'Cancelar',
            acceptButtonStyleClass: 'p-button-danger',
            accept: async () => {
                await this.tareaService.eliminar(t.idtarea);
            }
        });
    }

    // ─────────────────────────────────────────────────────────────
    // Diálogo crear / editar
    // ─────────────────────────────────────────────────────────────

    private formVacio(): FormTarea {
        return {
            titulo: '',
            descripcion: '',
            categoria: 'otro',
            prioridad: 'media',
            fecha_limite: '',
            hora_limite: '',
            repeticion: 'ninguna',
            responsable: '',
            checklist: [],
            notificar_whatsapp: true,
            notificar_email: true
        };
    }

    abrirDialogo(): void {
        this.editando = null;
        this.form = this.formVacio();
        this.form.titulo = this.quickTitulo.trim();
        if (this.quickCategoria) this.form.categoria = this.quickCategoria;
        this.form.fecha_limite = fechaHoyLima();
        this.nuevoItemTexto = '';
        this.dialogVisible = true;
    }

    editar(t: Tarea): void {
        this.editando = t;
        this.form = {
            titulo: t.titulo,
            descripcion: t.descripcion || '',
            categoria: t.categoria,
            prioridad: t.prioridad,
            fecha_limite: t.fecha_limite || '',
            hora_limite: t.hora_limite || '',
            repeticion: t.repeticion,
            responsable: t.responsable || '',
            checklist: t.checklist.map((c) => ({ ...c })),
            notificar_whatsapp: t.notificar_whatsapp !== false,
            notificar_email: t.notificar_email !== false
        };
        this.nuevoItemTexto = '';
        this.dialogVisible = true;
    }

    fijarFecha(tipo: 'hoy' | 'manana' | 'semana' | 'ninguna'): void {
        const hoy = fechaHoyLima();
        this.form.fecha_limite = { hoy, manana: sumarDias(hoy, 1), semana: sumarDias(hoy, 7), ninguna: '' }[tipo];
        if (tipo === 'ninguna') {
            this.form.hora_limite = '';
            this.form.repeticion = 'ninguna';
        }
    }

    agregarItem(): void {
        const texto = this.nuevoItemTexto.trim();
        if (!texto) return;
        this.form.checklist = [...this.form.checklist, { texto, hecho: false }];
        this.nuevoItemTexto = '';
    }

    quitarItem(indice: number): void {
        this.form.checklist = this.form.checklist.filter((_, i) => i !== indice);
    }

    async guardarDialogo(): Promise<void> {
        const titulo = this.form.titulo.trim();
        if (!titulo) {
            this.messageService.add({ severity: 'warn', summary: 'Falta el título', detail: 'Escribe qué debes hacer.', life: 3000 });
            return;
        }
        // Ítem escrito pero sin confirmar con Enter
        if (this.nuevoItemTexto.trim()) this.agregarItem();

        let fecha = this.form.fecha_limite || null;
        const hora = this.form.hora_limite || null;
        if ((hora || this.form.repeticion !== 'ninguna') && !fecha) fecha = fechaHoyLima();

        const datos = {
            titulo,
            descripcion: this.form.descripcion,
            categoria: this.form.categoria,
            prioridad: this.form.prioridad,
            fecha_limite: fecha,
            hora_limite: hora,
            repeticion: this.form.repeticion,
            responsable: this.form.responsable,
            checklist: this.form.checklist,
            notificar_whatsapp: this.form.notificar_whatsapp,
            notificar_email: this.form.notificar_email
        };

        this.guardando = true;
        try {
            const res = this.editando ? await this.tareaService.actualizar(this.editando.idtarea, datos) : await this.tareaService.crear(datos);
            if (res.success) {
                this.dialogVisible = false;
                if (!this.editando) {
                    this.quickTitulo = '';
                    this.quickCategoria = null;
                }
                this.messageService.add({
                    severity: 'success',
                    summary: this.editando ? 'Tarea actualizada' : 'Tarea creada',
                    detail: titulo,
                    life: 2500
                });
            } else {
                this.messageService.add({ severity: 'error', summary: 'No se pudo guardar', detail: res.error, life: 5000 });
            }
        } finally {
            this.guardando = false;
        }
    }

    // ─────────────────────────────────────────────────────────────
    // Avisos
    // ─────────────────────────────────────────────────────────────

    alternarVoz(): void {
        this.vozActiva = !this.vozActiva;
        guardarVozTareas(this.vozActiva);
        if (this.vozActiva) hablarTarea('Aviso por voz activado');
    }

    async activarNotificaciones(): Promise<void> {
        this.permisoNotif = await pedirPermisoNotificaciones();
        if (this.permisoNotif === 'granted') {
            this.messageService.add({
                severity: 'success',
                summary: 'Avisos activados',
                detail: 'Te avisaremos aunque estés en otra pestaña (con el sistema abierto).',
                life: 4000
            });
        }
    }

    probarAviso(): void {
        reproducirSonidoTarea();
        this.tareaService.emitirAvisoPrueba();
    }

    // ─────────────────────────────────────────────────────────────
    // Avisos al celular (WhatsApp y Correo)
    // ─────────────────────────────────────────────────────────────

    get tieneCanalCelularActivo(): boolean {
        return Boolean(
            (this.configCelular.whatsapp_activo && this.configCelular.whatsapp_telefono) ||
                (this.configCelular.email_activo && this.configCelular.email_destino)
        );
    }

    async cargarConfigCelular(): Promise<void> {
        const res = await this.tareaService.cargarConfigNotificacion();
        this.configCelular = res.data;
        this.configTablaFaltante = res.tablaNoInstalada;
    }

    abrirConfigCelular(): void {
        this.cargarConfigCelular();
        this.configCelularVisible = true;
    }

    async guardarConfigCelular(): Promise<void> {
        if (this.configCelular.whatsapp_activo && !this.tareaService.normalizarTelefonoPeru(this.configCelular.whatsapp_telefono)) {
            this.messageService.add({ severity: 'warn', summary: 'Falta tu WhatsApp', detail: 'Ingresa tu número de celular (ej: 991687503).', life: 3500 });
            return;
        }
        if (this.configCelular.email_activo && !String(this.configCelular.email_destino || '').includes('@')) {
            this.messageService.add({ severity: 'warn', summary: 'Falta tu correo', detail: 'Ingresa un correo válido para recibir los avisos.', life: 3500 });
            return;
        }

        this.guardandoConfig = true;
        try {
            const res = await this.tareaService.guardarConfigNotificacion(this.configCelular);
            if (!res.success) {
                this.messageService.add({ severity: 'error', summary: 'No se pudo guardar', detail: res.error, life: 4500 });
                return;
            }
            if (res.data) this.configCelular = res.data;
            this.configTablaFaltante = Boolean(res.tablaNoInstalada);
            this.messageService.add({
                severity: res.tablaNoInstalada ? 'warn' : 'success',
                summary: res.tablaNoInstalada ? 'Guardado en este equipo' : 'Configuración guardada',
                detail: res.tablaNoInstalada
                    ? 'Ejecuta la migración 20261211000100 en Supabase para activar los avisos automáticos en la nube.'
                    : 'Tus recordatorios se enviarán automáticamente al celular según lo configurado.',
                life: 4500
            });
            if (!res.tablaNoInstalada) this.configCelularVisible = false;
        } finally {
            this.guardandoConfig = false;
        }
    }

    async probarWhatsApp(): Promise<void> {
        const tel = this.tareaService.normalizarTelefonoPeru(this.configCelular.whatsapp_telefono);
        if (!tel) {
            this.messageService.add({ severity: 'warn', summary: 'Falta tu número', detail: 'Escribe tu celular de WhatsApp primero.', life: 3000 });
            return;
        }
        this.probandoWhatsApp = true;
        try {
            await this.tareaService.guardarConfigNotificacion({ ...this.configCelular, whatsapp_telefono: tel });
            const res = await this.tareaService.probarWhatsApp(tel);
            if (res.whatsapp?.ok) {
                this.messageService.add({ severity: 'success', summary: 'WhatsApp enviado', detail: `Revisa tu WhatsApp (+${tel}).`, life: 4500 });
            } else {
                const detalle = res.whatsapp?.error || res.error || 'No se pudo enviar el WhatsApp.';
                this.messageService.add({ severity: 'warn', summary: 'No se pudo enviar WhatsApp', detail: detalle, life: 7000 });
            }
        } finally {
            this.probandoWhatsApp = false;
        }
    }

    async probarEmail(): Promise<void> {
        const correo = String(this.configCelular.email_destino || '').trim();
        if (!correo.includes('@')) {
            this.messageService.add({ severity: 'warn', summary: 'Falta tu correo', detail: 'Escribe tu correo electrónico primero.', life: 3000 });
            return;
        }
        this.probandoEmail = true;
        try {
            await this.tareaService.guardarConfigNotificacion({ ...this.configCelular, email_destino: correo });
            const res = await this.tareaService.probarEmail(correo);
            if (res.email?.ok) {
                this.messageService.add({ severity: 'success', summary: 'Correo enviado', detail: `Revisa tu bandeja en ${correo}.`, life: 4500 });
            } else {
                const detalle = res.email?.error || res.error || 'No se pudo enviar el correo.';
                this.messageService.add({ severity: 'warn', summary: 'No se pudo enviar Correo', detail: detalle, life: 7000 });
            }
        } finally {
            this.probandoEmail = false;
        }
    }

    async enviarResumenAhora(): Promise<void> {
        this.enviandoResumen = true;
        try {
            await this.tareaService.guardarConfigNotificacion(this.configCelular);
            const res = await this.tareaService.enviarResumenAhora();
            if (res.ok) {
                this.messageService.add({ severity: 'success', summary: 'Proceso ejecutado', detail: 'Se revisaron tus tareas pendientes para envío.', life: 3500 });
            } else {
                this.messageService.add({ severity: 'warn', summary: 'Aviso', detail: res.error || 'Activa WhatsApp o Correo antes de enviar.', life: 5000 });
            }
        } finally {
            this.enviandoResumen = false;
        }
    }

    async enviarTareaAlCelular(t: Tarea): Promise<void> {
        if (this.enviandoTareaIds.has(t.idtarea)) return;

        // Si ningún canal automático está activo/configurado aún, abrir WhatsApp directo como respaldo
        if (!this.tieneCanalCelularActivo) {
            window.open(this.tareaService.enlaceWhatsAppManual(t, this.configCelular.whatsapp_telefono), '_blank', 'noopener,noreferrer');
            return;
        }

        this.enviandoTareaIds.add(t.idtarea);
        try {
            const res = await this.tareaService.enviarTareaAlCelular(t.idtarea, true, 'ambos');
            if (res.ok) {
                const canales: string[] = [];
                if (res.whatsapp?.ok) canales.push('WhatsApp');
                if (res.email?.ok) canales.push('Correo');
                this.messageService.add({
                    severity: 'success',
                    summary: 'Recordatorio enviado',
                    detail: `Se envió "${t.titulo}" por ${canales.join(' y ')}.`,
                    life: 3500
                });
            } else if (res.funcionNoDesplegada || res.whatsapp?.requiereVentana24h) {
                this.messageService.add({
                    severity: 'warn',
                    summary: 'Abriendo WhatsApp directo',
                    detail: res.whatsapp?.error || res.error || 'Usa este enlace para enviarte el recordatorio.',
                    life: 6000
                });
                window.open(this.tareaService.enlaceWhatsAppManual(t, this.configCelular.whatsapp_telefono), '_blank', 'noopener,noreferrer');
            } else {
                const err = res.whatsapp?.error || res.email?.error || res.error || 'No se pudo enviar.';
                this.messageService.add({ severity: 'error', summary: 'Error enviando aviso', detail: err, life: 6000 });
            }
        } finally {
            this.enviandoTareaIds.delete(t.idtarea);
        }
    }

    async subirLocales(): Promise<void> {
        this.subiendoLocales = true;
        try {
            const res = await this.tareaService.subirLocales();
            if (res.error) {
                this.messageService.add({ severity: 'error', summary: 'No se pudo subir', detail: res.error, life: 5000 });
            } else {
                this.localesPendientes = 0;
                this.messageService.add({ severity: 'success', summary: 'Listo', detail: `${res.subidas} tarea(s) sincronizadas con Supabase.`, life: 3500 });
            }
        } finally {
            this.subiendoLocales = false;
        }
    }
}
