import { Component, ElementRef, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Subscription, interval } from 'rxjs';
import { ConfirmationService, MessageService } from 'primeng/api';
import { ImportsModule } from '../../imports';
import { SupabaseService } from '../../../services/supabase.service';
import {
    CATEGORIAS_TAREA,
    CategoriaTarea,
    ChecklistItem,
    DIAS_SEMANA_TAREA,
    PRIORIDADES_TAREA,
    PrioridadTarea,
    REPETICIONES_TAREA,
    RepeticionTarea,
    SituacionTarea,
    Tarea,
    TareaNotificacionConfig,
    TareaService,
    diaSemanaIso,
    diferenciaDias,
    fechaHoyLima,
    horaAhoraLima,
    proximaFechaDiaria,
    proximaFechaMensual,
    proximaFechaSemanal,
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
    repeticion_dias: number[];
    repeticion_dia_mes: number;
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
    readonly diasSemana = DIAS_SEMANA_TAREA;
    readonly diasMesOpciones = Array.from({ length: 31 }, (_, i) => ({
        value: i + 1,
        label: i === 30 ? 'Día 31 (o último del mes)' : `Día ${i + 1}`
    }));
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
    fechaPicker: Date | null = null;
    horaPicker: Date | null = null;
    trabajadores: Array<{ nombre: string; cargo: string; etiqueta: string }> = [];
    cargandoTrabajadores = false;
    nuevoItemTexto = '';
    guardando = false;

    private subs: Subscription[] = [];

    constructor(
        private tareaService: TareaService,
        private supabaseService: SupabaseService,
        private messageService: MessageService,
        private confirmationService: ConfirmationService
    ) {}

    ngOnInit(): void {
        this.tareaService.iniciarMonitoreo();
        this.cargarConfigCelular();
        this.cargarTrabajadores();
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

    nombreRepeticion(t: Tarea): string {
        if (t.repeticion === 'diaria') return 'Todos los días';
        if (t.repeticion === 'semanal') {
            const dias = t.repeticion_dias && t.repeticion_dias.length > 0
                ? t.repeticion_dias
                : t.fecha_limite
                  ? [diaSemanaIso(t.fecha_limite)]
                  : [];
            if (dias.length > 0) {
                const nombres = dias
                    .map((d) => this.diasSemana.find((x) => x.value === d)?.corto)
                    .filter(Boolean)
                    .join(', ');
                return `Cada ${nombres}`;
            }
            return 'Cada semana';
        }
        if (t.repeticion === 'mensual') {
            const dia = t.repeticion_dia_mes || (t.fecha_limite ? Number(t.fecha_limite.slice(8, 10)) : null);
            return dia ? `Día ${dia} de cada mes` : 'Cada mes';
        }
        return '';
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
            this.messageService.add({ severity: 'success', summary: '¡Hecha!', detail: `${t.titulo} marcada como completada.`, life: 3000 });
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
        const hoy = fechaHoyLima();
        return {
            titulo: '',
            descripcion: '',
            categoria: 'otro',
            prioridad: 'media',
            fecha_limite: '',
            hora_limite: '',
            repeticion: 'ninguna',
            repeticion_dias: [diaSemanaIso(hoy)],
            repeticion_dia_mes: Number(hoy.slice(8, 10)) || 1,
            responsable: '',
            checklist: [],
            notificar_whatsapp: true,
            notificar_email: true
        };
    }

    async cargarTrabajadores(): Promise<void> {
        this.cargandoTrabajadores = true;
        try {
            const res = await this.supabaseService.getTrabajadores();
            const lista = Array.isArray(res?.data) ? res.data : [];
            const vistos = new Set<string>();
            const opciones: Array<{ nombre: string; cargo: string; etiqueta: string }> = [];

            for (const p of lista) {
                const rawNombre =
                    p.nombreCompleto ||
                    `${p.nombres || ''} ${p.apellidopat || ''} ${p.apellidomat || ''}`.trim();
                const nombre = rawNombre
                    .replace(/\s+\./g, '')
                    .replace(/\s+/g, ' ')
                    .trim();
                if (!nombre) continue;
                const clave = this.normalizarTexto(nombre);
                if (vistos.has(clave)) continue;
                vistos.add(clave);

                const cargo = String(p.perfilNombre || p.perfil?.nombre || 'Personal').trim();
                opciones.push({
                    nombre,
                    cargo,
                    etiqueta: cargo ? `${nombre} (${cargo})` : nombre
                });
            }

            this.trabajadores = opciones.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
        } catch (err) {
            console.warn('[Tareas] No se pudo cargar trabajadores:', err);
        } finally {
            this.cargandoTrabajadores = false;
        }
    }

    private parseYmdToDate(ymd: string): Date | null {
        if (!ymd) return null;
        const [y, m, d] = ymd.split('-').map(Number);
        if (!y || !m || !d) return null;
        return new Date(y, m - 1, d);
    }

    private formatDateToYmd(d: Date): string {
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
    }

    private parseHmToDate(hm: string): Date | null {
        if (!hm) return null;
        const [hh, mm] = hm.split(':').map(Number);
        if (isNaN(hh) || isNaN(mm)) return null;
        return new Date(2000, 0, 1, hh, mm, 0);
    }

    private formatDateToHm(d: Date): string {
        const hh = String(d.getHours()).padStart(2, '0');
        const mm = String(d.getMinutes()).padStart(2, '0');
        return `${hh}:${mm}`;
    }

    private sincronizarPickersDesdeForm(): void {
        this.fechaPicker = this.parseYmdToDate(this.form.fecha_limite);
        this.horaPicker = this.parseHmToDate(this.form.hora_limite);
    }

    onFechaPickerChange(val: Date | null): void {
        this.fechaPicker = val;
        if (val instanceof Date && !isNaN(val.getTime())) {
            this.form.fecha_limite = this.formatDateToYmd(val);
        } else {
            this.form.fecha_limite = '';
            this.form.hora_limite = '';
            this.horaPicker = null;
        }
    }

    onHoraPickerChange(val: Date | null): void {
        this.horaPicker = val;
        if (val instanceof Date && !isNaN(val.getTime())) {
            this.form.hora_limite = this.formatDateToHm(val);
            if (!this.form.fecha_limite) {
                this.form.fecha_limite = fechaHoyLima();
                this.fechaPicker = this.parseYmdToDate(this.form.fecha_limite);
            }
        } else {
            this.form.hora_limite = '';
        }
    }

    fijarHoraDirecta(hm: string): void {
        this.form.hora_limite = hm;
        if (!this.form.fecha_limite) {
            this.form.fecha_limite = fechaHoyLima();
        }
        this.sincronizarPickersDesdeForm();
    }

    fijarEnMinutos(minutos: number): void {
        const target = new Date(Date.now() + minutos * 60000);
        this.form.fecha_limite = target.toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
        this.form.hora_limite = target.toLocaleTimeString('en-GB', {
            timeZone: 'America/Lima',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
        });
        this.sincronizarPickersDesdeForm();
    }

    limpiarHora(): void {
        this.form.hora_limite = '';
        this.horaPicker = null;
    }

    get horaYaPasoHoy(): boolean {
        return (
            this.form.repeticion === 'ninguna' &&
            this.form.fecha_limite === fechaHoyLima() &&
            !!this.form.hora_limite &&
            this.form.hora_limite < horaAhoraLima()
        );
    }

    onCambioRepeticion(): void {
        const hoy = fechaHoyLima();
        if (this.form.repeticion === 'semanal') {
            if (!this.form.repeticion_dias || this.form.repeticion_dias.length === 0) {
                this.form.repeticion_dias = [this.form.fecha_limite ? diaSemanaIso(this.form.fecha_limite) : diaSemanaIso(hoy)];
            }
        } else if (this.form.repeticion === 'mensual') {
            if (!this.form.repeticion_dia_mes) {
                this.form.repeticion_dia_mes = this.form.fecha_limite ? Number(this.form.fecha_limite.slice(8, 10)) : Number(hoy.slice(8, 10));
            }
        } else if (this.form.repeticion === 'ninguna' && !this.form.fecha_limite) {
            this.form.fecha_limite = hoy;
            this.sincronizarPickersDesdeForm();
        }
    }

    toggleDiaSemana(diaIso: number): void {
        const actual = this.form.repeticion_dias || [];
        if (actual.includes(diaIso)) {
            if (actual.length <= 1) return; // Mantener al menos 1 día seleccionado
            this.form.repeticion_dias = actual.filter((d) => d !== diaIso);
        } else {
            this.form.repeticion_dias = [...actual, diaIso].sort((a, b) => a - b);
        }
    }

    esDiaSemanaActivo(diaIso: number): boolean {
        return (this.form.repeticion_dias || []).includes(diaIso);
    }

    get resumenRepeticionForm(): string {
        const horaTxt = this.form.hora_limite ? ` a las ${this.form.hora_limite}` : ' (en resumen diario)';
        if (this.form.repeticion === 'diaria') {
            const prox = proximaFechaDiaria(this.form.hora_limite);
            const cuando = prox === fechaHoyLima() ? 'hoy' : 'mañana';
            return `Se recordará todos los días${horaTxt}. Próximo aviso: ${cuando}.`;
        }
        if (this.form.repeticion === 'semanal') {
            const dias = (this.form.repeticion_dias || [])
                .map((d) => this.diasSemana.find((x) => x.value === d)?.corto)
                .filter(Boolean)
                .join(', ');
            const prox = proximaFechaSemanal(this.form.repeticion_dias, this.form.hora_limite);
            return `Cada ${dias || 'semana'}${horaTxt}. Próximo aviso: ${this.formatoFechaCorta(prox)}.`;
        }
        if (this.form.repeticion === 'mensual') {
            const dia = this.form.repeticion_dia_mes || 1;
            const prox = proximaFechaMensual(dia, this.form.hora_limite);
            return `Cada día ${dia} del mes${horaTxt}. Próximo aviso: ${this.formatoFechaCorta(prox)}.`;
        }
        return '';
    }

    abrirDialogo(): void {
        this.editando = null;
        this.form = this.formVacio();
        this.form.titulo = this.quickTitulo.trim();
        if (this.quickCategoria) this.form.categoria = this.quickCategoria;
        this.form.fecha_limite = fechaHoyLima();
        this.nuevoItemTexto = '';
        this.sincronizarPickersDesdeForm();
        this.dialogVisible = true;
    }

    editar(t: Tarea): void {
        this.editando = t;
        const hoy = fechaHoyLima();
        const diasEdit =
            t.repeticion_dias && t.repeticion_dias.length > 0
                ? [...t.repeticion_dias]
                : t.fecha_limite
                  ? [diaSemanaIso(t.fecha_limite)]
                  : [diaSemanaIso(hoy)];
        const diaMesEdit =
            t.repeticion_dia_mes || (t.fecha_limite ? Number(t.fecha_limite.slice(8, 10)) : Number(hoy.slice(8, 10)));

        this.form = {
            titulo: t.titulo,
            descripcion: t.descripcion || '',
            categoria: t.categoria,
            prioridad: t.prioridad,
            fecha_limite: t.fecha_limite || '',
            hora_limite: t.hora_limite || '',
            repeticion: t.repeticion,
            repeticion_dias: diasEdit,
            repeticion_dia_mes: diaMesEdit,
            responsable: t.responsable || '',
            checklist: t.checklist.map((c) => ({ ...c })),
            notificar_whatsapp: t.notificar_whatsapp !== false,
            notificar_email: t.notificar_email !== false
        };
        this.nuevoItemTexto = '';
        this.sincronizarPickersDesdeForm();
        this.dialogVisible = true;
    }

    fijarFecha(tipo: 'hoy' | 'manana' | 'semana' | 'ninguna'): void {
        const hoy = fechaHoyLima();
        this.form.fecha_limite = { hoy, manana: sumarDias(hoy, 1), semana: sumarDias(hoy, 7), ninguna: '' }[tipo];
        if (tipo === 'ninguna') {
            this.form.hora_limite = '';
            this.form.repeticion = 'ninguna';
        }
        this.sincronizarPickersDesdeForm();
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

        const hora = this.form.hora_limite || null;
        let fecha: string | null = this.form.fecha_limite || null;
        let repDias: number[] = [];
        let repDiaMes: number | null = null;

        if (this.form.repeticion === 'diaria') {
            fecha = proximaFechaDiaria(hora);
        } else if (this.form.repeticion === 'semanal') {
            repDias = (this.form.repeticion_dias || []).filter((d) => d >= 1 && d <= 7);
            if (repDias.length === 0) {
                this.messageService.add({ severity: 'warn', summary: 'Elige un día', detail: 'Selecciona al menos un día de la semana.', life: 3000 });
                return;
            }
            fecha = proximaFechaSemanal(repDias, hora);
        } else if (this.form.repeticion === 'mensual') {
            repDiaMes = Math.min(31, Math.max(1, Number(this.form.repeticion_dia_mes) || 1));
            fecha = proximaFechaMensual(repDiaMes, hora);
        } else if (hora && !fecha) {
            fecha = fechaHoyLima();
        }

        const datos = {
            titulo,
            descripcion: this.form.descripcion,
            categoria: this.form.categoria,
            prioridad: this.form.prioridad,
            fecha_limite: fecha,
            hora_limite: hora,
            repeticion: this.form.repeticion,
            repeticion_dias: repDias,
            repeticion_dia_mes: repDiaMes,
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
            const res = await this.tareaService.probarWhatsApp(tel);
            if (res.whatsapp?.ok) {
                this.configCelular.whatsapp_activo = true;
                this.configCelular.whatsapp_telefono = tel;
                await this.tareaService.guardarConfigNotificacion(this.configCelular);
                this.messageService.add({
                    severity: 'success',
                    summary: 'WhatsApp enviado y activado',
                    detail: `Revisa tu WhatsApp (+${tel}). Los avisos por WhatsApp quedaron activados.`,
                    life: 4500
                });
            } else {
                await this.tareaService.guardarConfigNotificacion({ ...this.configCelular, whatsapp_telefono: tel });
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
            const res = await this.tareaService.probarEmail(correo);
            if (res.email?.ok) {
                this.configCelular.email_activo = true;
                this.configCelular.email_destino = correo;
                await this.tareaService.guardarConfigNotificacion(this.configCelular);
                this.messageService.add({
                    severity: 'success',
                    summary: 'Correo enviado y activado',
                    detail: `Revisa tu bandeja en ${correo}. Los avisos por correo quedaron activados.`,
                    life: 4500
                });
            } else {
                await this.tareaService.guardarConfigNotificacion({ ...this.configCelular, email_destino: correo });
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
