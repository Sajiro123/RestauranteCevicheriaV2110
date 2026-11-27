import {
    ChangeDetectorRef,
    Component,
    ElementRef,
    EventEmitter,
    HostListener,
    Input,
    OnChanges,
    OnDestroy,
    OnInit,
    Output,
    SimpleChanges,
    ViewChild
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ConfirmationService, MessageService } from 'primeng/api';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { TooltipModule } from 'primeng/tooltip';
import { Mesa } from '../../../../model/Mesa';
import {
    ColorZona,
    ElementoPlano,
    EstiloDivision,
    MesaLayoutPos,
    PALETTE_ELEMENTOS,
    PaletteItemDef,
    PlanoPisoConfig,
    TipoElementoPlano,
    TipoFormaMesa
} from '../../../../model/PlanoSalon';
import { PlanoSalonService } from '../../../service/plano-salon.service';

type ResizeDirection = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

interface ActiveInteraction {
    mode: 'move' | 'resize';
    targetKind: 'mesa' | 'elemento';
    targetKey: string; // mesa.numero or elemento.id
    resizeDir?: ResizeDirection;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    canvasWidth: number;
    canvasHeight: number;
    hasMoved: boolean;
}

@Component({
    selector: 'app-plano-mesas',
    standalone: true,
    imports: [CommonModule, FormsModule, TooltipModule, ConfirmDialogModule],
    templateUrl: './plano-mesas.component.html',
    styleUrls: ['./plano-mesas.component.scss']
})
export class PlanoMesasComponent implements OnInit, OnChanges, OnDestroy {
    @ViewChild('planoCanvas') planoCanvasRef?: ElementRef<HTMLDivElement>;

    @Input() mesas: Mesa[] = [];
    @Input() estadomesa: Record<string, { mesa: string; value: number; piso?: any } | undefined> = {};
    @Input() mesaSeleccionada: Mesa | null = null;
    @Input() activeTabIndex: number = 0;
    @Input() isCompactView: boolean = false;
    @Input() canEdit: boolean = true;
    @Input() getTiempoFn?: (numero: string) => string;
    @Input() getTotalFn?: (numero: string) => string;

    @Output() activeTabIndexChange = new EventEmitter<number>();
    @Output() mesaClick = new EventEmitter<Mesa>();
    @Output() editModeChange = new EventEmitter<boolean>();
    @Output() mesasChanged = new EventEmitter<void>();

    readonly paletteItems: PaletteItemDef[] = PALETTE_ELEMENTOS;

    readonly estilosDivision: Array<{ value: EstiloDivision; label: string }> = [
        { value: 'madera', label: 'Madera' },
        { value: 'muro', label: 'Muro' },
        { value: 'vidrio', label: 'Vidrio' },
        { value: 'barra', label: 'Barra' }
    ];

    readonly coloresZona: Array<{ value: ColorZona; label: string; hex: string }> = [
        { value: 'ambar', label: 'Ámbar', hex: '#f59e0b' },
        { value: 'esmeralda', label: 'Esmeralda', hex: '#10b981' },
        { value: 'azul', label: 'Azul', hex: '#38bdf8' },
        { value: 'terracota', label: 'Terracota', hex: '#f97316' },
        { value: 'piedra', label: 'Piedra', hex: '#a8a29e' }
    ];

    readonly presetsMesa: Array<{
        label: string;
        forma: TipoFormaMesa;
        sillas: number;
        w: number;
        h: number;
    }> = [
        { label: '2', forma: 'compacta', sillas: 2, w: 12.5, h: 19 },
        { label: '4', forma: 'cuadrada', sillas: 4, w: 15, h: 23.5 },
        { label: '4●', forma: 'redonda', sillas: 4, w: 15, h: 23.5 },
        { label: '6', forma: 'rectangular', sillas: 6, w: 20.5, h: 22.5 },
        { label: '8', forma: 'rectangular', sillas: 8, w: 26, h: 23 }
    ];

    planos: Record<'1' | '2', PlanoPisoConfig> = {
        '1': { piso: '1', mesas: {}, elementos: [] },
        '2': { piso: '2', mesas: {}, elementos: [] }
    };
    private planosSnapshot: Record<'1' | '2', PlanoPisoConfig> | null = null;

    isEditMode = false;
    snapToGrid = true;
    hasUnsavedChanges = false;
    isSaving = false;
    isMutatingMesa = false;
    mostrarPlanoEnMovil = false;

    // Selección activa dentro del editor
    selectedTarget: { kind: 'mesa' | 'elemento'; key: string } | null = null;
    editMesaNumeroDraft: string = '';

    // Estado de arrastre / redimensionamiento
    interaction: ActiveInteraction | null = null;
    private lastDragEndedAt = 0;
    guideX: number | null = null;
    guideY: number | null = null;

    // Drag-and-drop desde la paleta hacia el lienzo
    draggingPaletteItem: PaletteItemDef | null = null;
    dropPreview: { x: number; y: number; w: number; h: number; label: string; tipo: string } | null = null;

    // Popover / formulario rápido para crear mesa con número personalizado
    mostrarFormNuevaMesa = false;
    nuevaMesaNumero: number | null = null;
    nuevaMesaPresetIdx = 1; // 4 sillas cuadrada por defecto

    private realtimeChannel: any = null;
    private planosCargados = false;

    constructor(
        private planoService: PlanoSalonService,
        private messageService: MessageService,
        private confirmationService: ConfirmationService,
        private cd: ChangeDetectorRef
    ) {}

    get currentPiso(): '1' | '2' {
        return this.activeTabIndex === 1 ? '2' : '1';
    }

    get currentPlano(): PlanoPisoConfig {
        return this.planos[this.currentPiso];
    }

    get modoLocalFallback(): boolean {
        return this.planoService.modoLocalFallback;
    }

    get mesasDelPisoActual(): Mesa[] {
        return this.getMesasDePiso(this.currentPiso);
    }

    getMesasDePiso(piso: '1' | '2'): Mesa[] {
        return (this.mesas || []).filter(
            (m) => String(m.numero) !== '0' && String(m.piso) === piso
        );
    }

    getOcupadasCount(piso: '1' | '2'): number {
        return this.getMesasDePiso(piso).filter(
            (m) => this.estadomesa?.[m.numero]?.value === 1
        ).length;
    }

    async ngOnInit(): Promise<void> {
        // 1. Pintar de inmediato desde caché local sin esperar red ni borrar mesas guardadas
        this.planos = this.planoService.obtenerPlanosLocales(this.mesas || []);
        this.planosCargados = true;
        this.cd.detectChanges();

        // 2. Sincronizar con nube si existe tabla plano_salon
        await this.cargarPlanosIniciales();

        this.realtimeChannel = this.planoService.suscribirRealtime(async () => {
            if (!this.isEditMode && !this.interaction) {
                await this.cargarPlanosIniciales();
            }
        });
    }

    ngOnChanges(changes: SimpleChanges): void {
        if (changes['canEdit'] && !this.canEdit && this.isEditMode) {
            this.cancelarModoEdicion();
        }
        if (changes['mesas'] && this.planosCargados && !this.interaction) {
            const mesasP1 = this.getMesasDePiso('1');
            const mesasP2 = this.getMesasDePiso('2');
            const synced1 = this.planoService.sincronizarMesasEnPlano(this.planos['1'], mesasP1, mesasP2);
            const synced2 = this.planoService.sincronizarMesasEnPlano(this.planos['2'], mesasP2, mesasP1);
            this.planos = { '1': synced1, '2': synced2 };

            // Si aún no hay cambios pendientes en edición, persistir las mesas nuevas descubiertas
            if (!this.isEditMode && (mesasP1.length > 0 || mesasP2.length > 0)) {
                this.planoService.guardarLocal(this.planos);
            }
        }
    }

    ngOnDestroy(): void {
        if (this.realtimeChannel) {
            try {
                this.realtimeChannel.unsubscribe?.();
            } catch {
                // ignore cleanup errors
            }
        }
    }

    private async cargarPlanosIniciales(): Promise<void> {
        const cargados = await this.planoService.cargarPlanos(this.mesas || []);
        // Si el usuario entró a editar mientras esperaba la red, no sobrescribir sus cambios en curso
        if (this.isEditMode || this.interaction) {
            return;
        }
        // Re-sincronizar contra this.mesas actual (pudo llegar durante el await)
        const mesasP1 = this.getMesasDePiso('1');
        const mesasP2 = this.getMesasDePiso('2');
        this.planos = {
            '1': this.planoService.sincronizarMesasEnPlano(cargados['1'], mesasP1, mesasP2),
            '2': this.planoService.sincronizarMesasEnPlano(cargados['2'], mesasP2, mesasP1)
        };
        if (mesasP1.length > 0 || mesasP2.length > 0) {
            this.planoService.guardarLocal(this.planos);
        }
        this.planosCargados = true;
        this.cd.detectChanges();
    }

    // ─── Navegación de Pisos ──────────────────────────────────────────────────

    seleccionarPiso(index: 0 | 1): void {
        if (this.activeTabIndex === index) return;
        this.activeTabIndex = index;
        this.activeTabIndexChange.emit(index);
        this.selectedTarget = null;
        this.mostrarFormNuevaMesa = false;
    }

    // ─── Modo Edición ─────────────────────────────────────────────────────────

    activarModoEdicion(): void {
        if (!this.canEdit) {
            this.messageService.add({
                severity: 'warn',
                summary: 'Acceso restringido',
                detail: 'Solo el perfil Administrador puede editar el plano del salón.',
                life: 3000
            });
            return;
        }
        this.planosSnapshot = {
            '1': this.planoService.clonarPlano(this.planos['1']),
            '2': this.planoService.clonarPlano(this.planos['2'])
        };
        this.isEditMode = true;
        this.hasUnsavedChanges = false;
        this.selectedTarget = null;
        this.mostrarFormNuevaMesa = false;
        this.editModeChange.emit(true);
    }

    cancelarModoEdicion(): void {
        if (this.planosSnapshot) {
            const mesasP1 = this.getMesasDePiso('1');
            const mesasP2 = this.getMesasDePiso('2');
            this.planos = {
                '1': this.planoService.sincronizarMesasEnPlano(
                    this.planosSnapshot['1'],
                    mesasP1,
                    mesasP2
                ),
                '2': this.planoService.sincronizarMesasEnPlano(
                    this.planosSnapshot['2'],
                    mesasP2,
                    mesasP1
                )
            };
        }
        this.planosSnapshot = null;
        this.isEditMode = false;
        this.hasUnsavedChanges = false;
        this.selectedTarget = null;
        this.mostrarFormNuevaMesa = false;
        this.editModeChange.emit(false);
    }

    async guardarPlano(): Promise<void> {
        this.isSaving = true;
        const res = await this.planoService.guardarPlanos(this.planos);
        this.isSaving = false;
        this.hasUnsavedChanges = false;
        this.planosSnapshot = null;
        this.isEditMode = false;
        this.selectedTarget = null;
        this.mostrarFormNuevaMesa = false;
        this.editModeChange.emit(false);

        if (res.savedToCloud) {
            this.messageService.add({
                severity: 'success',
                summary: 'Plano guardado',
                detail: 'La distribución del salón se guardó y sincronizó correctamente.',
                life: 3000
            });
        } else {
            this.messageService.add({
                severity: 'success',
                summary: 'Plano guardado en este equipo',
                detail: 'Cambios guardados localmente. Ejecuta la migración plano_salon en Supabase para sincronizar entre dispositivos.',
                life: 4500
            });
        }
        this.cd.detectChanges();
    }

    confirmarRestablecerPiso(): void {
        const pisoNombre = this.currentPiso === '1' ? 'Primer Piso' : 'Segundo Piso';
        this.confirmationService.confirm({
            key: 'planoConfirm',
            message: `¿Restablecer la distribución visual del ${pisoNombre} al diseño original? Las mesas existentes no se eliminarán.`,
            header: 'Restablecer plano',
            icon: 'pi pi-refresh',
            acceptLabel: 'Sí, restablecer',
            rejectLabel: 'Cancelar',
            accept: () => {
                const piso = this.currentPiso;
                this.planos[piso] = this.planoService.crearPlanoDefault(
                    piso,
                    this.getMesasDePiso(piso)
                );
                this.selectedTarget = null;
                this.hasUnsavedChanges = true;
                this.messageService.add({
                    severity: 'info',
                    summary: 'Diseño restablecido',
                    detail: `Se restauró la distribución base del ${pisoNombre}. Pulsa "Guardar plano" para confirmar.`,
                    life: 3000
                });
                this.cd.detectChanges();
            }
        });
    }

    // ─── Helpers de Posición & Render ─────────────────────────────────────────

    getMesaLayout(mesa: Mesa): MesaLayoutPos {
        const key = String(mesa.numero);
        const existing = this.currentPlano.mesas[key];
        if (existing) return existing;

        const created = this.planoService.calcularPosicionDefaultMesa(
            key,
            this.currentPiso,
            Object.values(this.currentPlano.mesas),
            this.currentPlano.elementos
        );
        this.currentPlano.mesas[key] = created;
        return created;
    }

    get selectedMesaObj(): Mesa | null {
        if (!this.selectedTarget || this.selectedTarget.kind !== 'mesa') return null;
        return (
            this.mesasDelPisoActual.find((m) => String(m.numero) === this.selectedTarget?.key) ||
            null
        );
    }

    get selectedMesaLayout(): MesaLayoutPos | null {
        if (!this.selectedTarget || this.selectedTarget.kind !== 'mesa') return null;
        return this.currentPlano.mesas[this.selectedTarget.key] || null;
    }

    get selectedElemento(): ElementoPlano | null {
        if (!this.selectedTarget || this.selectedTarget.kind !== 'elemento') return null;
        return (
            this.currentPlano.elementos.find((el) => el.id === this.selectedTarget?.key) || null
        );
    }

    isTargetSelected(kind: 'mesa' | 'elemento', key: string | number): boolean {
        return (
            this.isEditMode &&
            this.selectedTarget?.kind === kind &&
            this.selectedTarget?.key === String(key)
        );
    }

    isTargetDragging(kind: 'mesa' | 'elemento', key: string | number): boolean {
        return (
            this.interaction !== null &&
            this.interaction.hasMoved &&
            this.interaction.targetKind === kind &&
            this.interaction.targetKey === String(key)
        );
    }

    isNumeroMesaCambiado(): boolean {
        if (!this.selectedMesaObj) return false;
        return String(this.editMesaNumeroDraft).trim() !== String(this.selectedMesaObj.numero).trim();
    }

    getElementoZIndex(el: ElementoPlano): number {
        if (this.isTargetDragging('elemento', el.id)) return 35;
        if (this.isTargetSelected('elemento', el.id)) return 22;
        if (el.tipo === 'zona') return 1;
        if (el.tipo === 'division' || el.tipo === 'entrada' || el.tipo === 'escalera') return 3;
        return 4;
    }

    getMesaZIndex(mesa: Mesa): number {
        const key = String(mesa.numero);
        if (this.isTargetDragging('mesa', key)) return 40;
        if (this.isTargetSelected('mesa', key)) return 25;
        if (!this.isEditMode && String(this.mesaSeleccionada?.numero) === key) return 15;
        return 8;
    }

    isDivisionVertical(el: ElementoPlano): boolean {
        return el.h > el.w;
    }

    getTiempoTexto(numero: string | number): string {
        return this.getTiempoFn ? this.getTiempoFn(String(numero)) : '';
    }

    getTotalTexto(numero: string | number): string {
        return this.getTotalFn ? this.getTotalFn(String(numero)) : '0.00';
    }

    getChairsLayout(layout: MesaLayoutPos): {
        top: number[];
        bottom: number[];
        left: number[];
        right: number[];
    } {
        const sillas = layout.sillas || 4;
        const vertical = layout.rotacion === 90;

        if (layout.forma === 'compacta' || sillas <= 2) {
            return vertical
                ? { top: [], bottom: [], left: [0], right: [0] }
                : { top: [0], bottom: [0], left: [], right: [] };
        }
        if (sillas === 6) {
            return vertical
                ? { top: [0], bottom: [0], left: [0, 1], right: [0, 1] }
                : { top: [0, 1], bottom: [0, 1], left: [0], right: [0] };
        }
        if (sillas >= 8) {
            return vertical
                ? { top: [0], bottom: [0], left: [0, 1, 2], right: [0, 1, 2] }
                : { top: [0, 1, 2], bottom: [0, 1, 2], left: [0], right: [0] };
        }
        return { top: [0], bottom: [0], left: [0], right: [0] };
    }

    getBarStools(el: ElementoPlano): number[] {
        const count = el.w >= 26 ? 4 : el.w <= 12 ? 2 : 3;
        return Array.from({ length: count }, (_, i) => i);
    }

    // ─── Selección & Clicks ───────────────────────────────────────────────────

    onCanvasBackgroundClick(event: MouseEvent): void {
        if (!this.isEditMode) return;
        if (Date.now() - this.lastDragEndedAt < 200) return;
        const target = event.target as HTMLElement;
        if (
            target.classList.contains('plano-canvas') ||
            target.classList.contains('plano-canvas__grid-overlay')
        ) {
            this.selectedTarget = null;
        }
    }

    onMesaClick(mesa: Mesa, event: MouseEvent): void {
        event.stopPropagation();
        if (!this.isEditMode) {
            this.mesaClick.emit(mesa);
            return;
        }
        this.seleccionarTarget('mesa', String(mesa.numero));
    }

    onElementoClick(el: ElementoPlano, event: MouseEvent): void {
        event.stopPropagation();
        if (!this.isEditMode) return;
        this.seleccionarTarget('elemento', el.id);
    }

    private seleccionarTarget(kind: 'mesa' | 'elemento', key: string): void {
        this.selectedTarget = { kind, key };
        this.mostrarFormNuevaMesa = false;
        if (kind === 'mesa') {
            this.editMesaNumeroDraft = key;
        }
    }

    // ─── Motor de Arrastre y Redimensionado (Pointer Events) ──────────────────

    onItemPointerDown(
        kind: 'mesa' | 'elemento',
        rawKey: string | number,
        event: PointerEvent
    ): void {
        if (!this.isEditMode) return;
        if (event.button !== 0) return;
        const canvasEl = this.planoCanvasRef?.nativeElement;
        if (!canvasEl) return;

        event.stopPropagation();
        event.preventDefault();

        const key = String(rawKey);
        this.seleccionarTarget(kind, key);

        const rect = canvasEl.getBoundingClientRect();
        const item =
            kind === 'mesa'
                ? this.currentPlano.mesas[key]
                : this.currentPlano.elementos.find((e) => e.id === key);

        if (!item) return;

        this.interaction = {
            mode: 'move',
            targetKind: kind,
            targetKey: key,
            pointerId: event.pointerId,
            startClientX: event.clientX,
            startClientY: event.clientY,
            origX: item.x,
            origY: item.y,
            origW: item.w,
            origH: item.h,
            canvasWidth: rect.width || 1,
            canvasHeight: rect.height || 1,
            hasMoved: false
        };
    }

    onResizePointerDown(
        kind: 'mesa' | 'elemento',
        rawKey: string | number,
        dir: ResizeDirection,
        event: PointerEvent
    ): void {
        if (!this.isEditMode) return;
        if (event.button !== 0) return;
        const canvasEl = this.planoCanvasRef?.nativeElement;
        if (!canvasEl) return;

        event.stopPropagation();
        event.preventDefault();

        const key = String(rawKey);
        const rect = canvasEl.getBoundingClientRect();
        const item =
            kind === 'mesa'
                ? this.currentPlano.mesas[key]
                : this.currentPlano.elementos.find((e) => e.id === key);

        if (!item) return;

        this.interaction = {
            mode: 'resize',
            targetKind: kind,
            targetKey: key,
            resizeDir: dir,
            pointerId: event.pointerId,
            startClientX: event.clientX,
            startClientY: event.clientY,
            origX: item.x,
            origY: item.y,
            origW: item.w,
            origH: item.h,
            canvasWidth: rect.width || 1,
            canvasHeight: rect.height || 1,
            hasMoved: false
        };
    }

    @HostListener('window:pointermove', ['$event'])
    onWindowPointerMove(event: PointerEvent): void {
        if (!this.interaction) return;
        const act = this.interaction;

        const deltaPxX = event.clientX - act.startClientX;
        const deltaPxY = event.clientY - act.startClientY;

        if (!act.hasMoved && Math.hypot(deltaPxX, deltaPxY) < 3) {
            return;
        }
        act.hasMoved = true;

        const dxPct = (deltaPxX / act.canvasWidth) * 100;
        const dyPct = (deltaPxY / act.canvasHeight) * 100;

        const item =
            act.targetKind === 'mesa'
                ? this.currentPlano.mesas[act.targetKey]
                : this.currentPlano.elementos.find((e) => e.id === act.targetKey);

        if (!item) return;

        if (act.mode === 'move') {
            let nx = act.origX + dxPct;
            let ny = act.origY + dyPct;

            if (this.snapToGrid) {
                nx = this.snap(nx, 1.5);
                ny = this.snap(ny, 2);
            }

            // Guías inteligentes de alineación con otros elementos del mismo piso
            const align = this.calcularGuiasAlineacion(
                nx,
                ny,
                item.w,
                item.h,
                act.targetKind,
                act.targetKey
            );
            nx = align.x;
            ny = align.y;
            this.guideX = align.guideX;
            this.guideY = align.guideY;

            item.x = this.clamp(this.round2(nx), 0.5, 99.5 - item.w);
            item.y = this.clamp(this.round2(ny), 0.5, 99.5 - item.h);
            this.hasUnsavedChanges = true;
        } else if (act.mode === 'resize' && act.resizeDir) {
            this.aplicarResize(item, act, dxPct, dyPct);
            this.guideX = null;
            this.guideY = null;
            this.hasUnsavedChanges = true;
        }
    }

    @HostListener('window:pointerup')
    @HostListener('window:pointercancel')
    onWindowPointerUp(): void {
        if (!this.interaction) return;
        if (this.interaction.hasMoved) {
            this.lastDragEndedAt = Date.now();
        }
        this.interaction = null;
        this.guideX = null;
        this.guideY = null;
    }

    @HostListener('window:keydown', ['$event'])
    onWindowKeyDown(event: KeyboardEvent): void {
        if (!this.isEditMode || !this.selectedTarget) return;

        // Ignorar atajos si el usuario está escribiendo en un input
        const tag = (event.target as HTMLElement)?.tagName?.toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

        if (event.key === 'Escape') {
            this.selectedTarget = null;
            return;
        }

        if (event.key === 'Delete' || event.key === 'Backspace') {
            if (this.selectedTarget.kind === 'elemento') {
                event.preventDefault();
                this.eliminarElementoSeleccionado();
            }
            return;
        }

        const step = event.shiftKey ? 0.5 : 1.5;
        let dx = 0;
        let dy = 0;
        if (event.key === 'ArrowLeft') dx = -step;
        else if (event.key === 'ArrowRight') dx = step;
        else if (event.key === 'ArrowUp') dy = -step;
        else if (event.key === 'ArrowDown') dy = step;
        else return;

        event.preventDefault();
        const item =
            this.selectedTarget.kind === 'mesa'
                ? this.currentPlano.mesas[this.selectedTarget.key]
                : this.currentPlano.elementos.find((e) => e.id === this.selectedTarget?.key);
        if (!item) return;

        item.x = this.clamp(this.round2(item.x + dx), 0.5, 99.5 - item.w);
        item.y = this.clamp(this.round2(item.y + dy), 0.5, 99.5 - item.h);
        this.hasUnsavedChanges = true;
    }

    private aplicarResize(
        item: { x: number; y: number; w: number; h: number; tipo?: TipoElementoPlano },
        act: ActiveInteraction,
        dxPct: number,
        dyPct: number
    ): void {
        const isDivision = act.targetKind === 'elemento' && item.tipo === 'division';
        const isMesa = act.targetKind === 'mesa';

        const minW = isDivision ? 1.4 : isMesa ? 7 : 6;
        const minH = isDivision ? 1.4 : isMesa ? 10 : 5;
        const maxW = isMesa ? 55 : 98;
        const maxH = isMesa ? 65 : 98;

        let newX = act.origX;
        let newY = act.origY;
        let newW = act.origW;
        let newH = act.origH;
        const dir = act.resizeDir!;

        if (dir.includes('e')) {
            newW = act.origW + dxPct;
            if (this.snapToGrid && !isDivision) newW = this.snap(newW, 1.5);
            newW = this.clamp(newW, minW, Math.min(maxW, 99.5 - newX));
        }
        if (dir.includes('s')) {
            newH = act.origH + dyPct;
            if (this.snapToGrid && !isDivision) newH = this.snap(newH, 2);
            newH = this.clamp(newH, minH, Math.min(maxH, 99.5 - newY));
        }
        if (dir.includes('w')) {
            const rightEdge = act.origX + act.origW;
            let candX = act.origX + dxPct;
            if (this.snapToGrid && !isDivision) candX = this.snap(candX, 1.5);
            candX = this.clamp(candX, Math.max(0.5, rightEdge - maxW), rightEdge - minW);
            newX = candX;
            newW = rightEdge - candX;
        }
        if (dir.includes('n')) {
            const bottomEdge = act.origY + act.origH;
            let candY = act.origY + dyPct;
            if (this.snapToGrid && !isDivision) candY = this.snap(candY, 2);
            candY = this.clamp(candY, Math.max(0.5, bottomEdge - maxH), bottomEdge - minH);
            newY = candY;
            newH = bottomEdge - candY;
        }

        item.x = this.round2(newX);
        item.y = this.round2(newY);
        item.w = this.round2(newW);
        item.h = this.round2(newH);
    }

    private calcularGuiasAlineacion(
        x: number,
        y: number,
        w: number,
        h: number,
        selfKind: 'mesa' | 'elemento',
        selfKey: string
    ): { x: number; y: number; guideX: number | null; guideY: number | null } {
        const threshold = 0.85;
        let outX = x;
        let outY = y;
        let guideX: number | null = null;
        let guideY: number | null = null;

        const others: Array<{ x: number; y: number; w: number; h: number }> = [];
        for (const m of Object.values(this.currentPlano.mesas)) {
            if (selfKind === 'mesa' && m.numero === selfKey) continue;
            others.push(m);
        }
        for (const el of this.currentPlano.elementos) {
            if (selfKind === 'elemento' && el.id === selfKey) continue;
            if (el.tipo === 'zona') continue;
            others.push(el);
        }

        const myCenterX = x + w / 2;
        const myCenterY = y + h / 2;

        for (const o of others) {
            if (guideX === null) {
                if (Math.abs(x - o.x) <= threshold) {
                    outX = o.x;
                    guideX = o.x;
                } else if (Math.abs(myCenterX - (o.x + o.w / 2)) <= threshold) {
                    outX = o.x + o.w / 2 - w / 2;
                    guideX = o.x + o.w / 2;
                } else if (Math.abs(x + w - (o.x + o.w)) <= threshold) {
                    outX = o.x + o.w - w;
                    guideX = o.x + o.w;
                }
            }
            if (guideY === null) {
                if (Math.abs(y - o.y) <= threshold) {
                    outY = o.y;
                    guideY = o.y;
                } else if (Math.abs(myCenterY - (o.y + o.h / 2)) <= threshold) {
                    outY = o.y + o.h / 2 - h / 2;
                    guideY = o.y + o.h / 2;
                } else if (Math.abs(y + h - (o.y + o.h)) <= threshold) {
                    outY = o.y + o.h - h;
                    guideY = o.y + o.h;
                }
            }
            if (guideX !== null && guideY !== null) break;
        }

        return { x: outX, y: outY, guideX, guideY };
    }

    // ─── Paleta: Click o Arrastrar-y-Soltar al lienzo ─────────────────────────

    onPaletteDragStart(item: PaletteItemDef, event: DragEvent): void {
        this.draggingPaletteItem = item;
        if (event.dataTransfer) {
            event.dataTransfer.effectAllowed = 'copy';
            event.dataTransfer.setData('text/plain', item.tipo);
        }
    }

    onPaletteDragEnd(): void {
        this.draggingPaletteItem = null;
        this.dropPreview = null;
    }

    onCanvasDragOver(event: DragEvent): void {
        if (!this.isEditMode || !this.draggingPaletteItem) return;
        event.preventDefault();
        if (event.dataTransfer) {
            event.dataTransfer.dropEffect = 'copy';
        }
        const canvasEl = this.planoCanvasRef?.nativeElement;
        if (!canvasEl) return;

        const rect = canvasEl.getBoundingClientRect();
        const item = this.draggingPaletteItem;
        let x = ((event.clientX - rect.left) / rect.width) * 100 - item.defaultW / 2;
        let y = ((event.clientY - rect.top) / rect.height) * 100 - item.defaultH / 2;

        if (this.snapToGrid) {
            x = this.snap(x, 1.5);
            y = this.snap(y, 2);
        }

        x = this.clamp(this.round2(x), 0.5, 99.5 - item.defaultW);
        y = this.clamp(this.round2(y), 0.5, 99.5 - item.defaultH);

        this.dropPreview = {
            x,
            y,
            w: item.defaultW,
            h: item.defaultH,
            label: item.defaultLabel,
            tipo: item.tipo
        };
    }

    onCanvasDragLeave(event: DragEvent): void {
        const canvasEl = this.planoCanvasRef?.nativeElement;
        if (canvasEl && !canvasEl.contains(event.relatedTarget as Node)) {
            this.dropPreview = null;
        }
    }

    async onCanvasDrop(event: DragEvent): Promise<void> {
        if (!this.isEditMode || !this.draggingPaletteItem) return;
        event.preventDefault();
        const item = this.draggingPaletteItem;
        const preview = this.dropPreview;
        this.draggingPaletteItem = null;
        this.dropPreview = null;

        if (item.tipo === 'mesa') {
            const nextNum = await this.planoService.obtenerSiguienteNumeroMesa();
            await this.crearMesaEnPosicion(nextNum, preview ? { x: preview.x, y: preview.y } : undefined);
        } else {
            this.agregarElementoArquitectonico(item, preview ? { x: preview.x, y: preview.y } : undefined);
        }
    }

    async onPaletteItemClick(item: PaletteItemDef): Promise<void> {
        if (!this.isEditMode) return;
        if (item.tipo === 'mesa') {
            this.mostrarFormNuevaMesa = !this.mostrarFormNuevaMesa;
            if (this.mostrarFormNuevaMesa) {
                this.selectedTarget = null;
                this.nuevaMesaNumero = await this.planoService.obtenerSiguienteNumeroMesa();
                this.cd.detectChanges();
            }
            return;
        }
        this.agregarElementoArquitectonico(item);
    }

    agregarElementoArquitectonico(
        def: PaletteItemDef,
        pos?: { x: number; y: number }
    ): void {
        if (def.tipo === 'mesa') return;

        const existingSameType = this.currentPlano.elementos.filter((e) => e.tipo === def.tipo).length;
        const offset = (existingSameType % 5) * 3;
        const x = pos
            ? pos.x
            : this.clamp(this.round2(50 - def.defaultW / 2 + offset), 1, 99 - def.defaultW);
        const y = pos
            ? pos.y
            : this.clamp(this.round2(50 - def.defaultH / 2 + offset), 1, 99 - def.defaultH);

        const nuevo: ElementoPlano = {
            id: `${def.tipo}-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            tipo: def.tipo,
            label: def.defaultLabel,
            x,
            y,
            w: def.defaultW,
            h: def.defaultH,
            rotacion: 0,
            estiloDivision: def.estiloDivision,
            color: def.color
        };

        this.currentPlano.elementos = [...this.currentPlano.elementos, nuevo];
        this.seleccionarTarget('elemento', nuevo.id);
        this.hasUnsavedChanges = true;
    }

    // ─── Gestión de Mesas (Crear / Editar / Cambiar Piso / Eliminar) ──────────

    async confirmarCrearNuevaMesa(): Promise<void> {
        const num = Number(this.nuevaMesaNumero);
        if (!num || isNaN(num) || num <= 0) {
            this.messageService.add({
                severity: 'warn',
                summary: 'Número inválido',
                detail: 'Ingresa un número de mesa válido (mayor a 0).',
                life: 3000
            });
            return;
        }
        await this.crearMesaEnPosicion(num);
        this.mostrarFormNuevaMesa = false;
    }

    private async crearMesaEnPosicion(
        numero: number,
        pos?: { x: number; y: number }
    ): Promise<void> {
        this.isMutatingMesa = true;
        const preset = this.presetsMesa[this.nuevaMesaPresetIdx] || this.presetsMesa[1];
        const piso = this.currentPiso;

        const res = await this.planoService.crearMesa(numero, piso);
        this.isMutatingMesa = false;

        if (!res.success) {
            this.messageService.add({
                severity: 'warn',
                summary: 'No se pudo crear la mesa',
                detail: (res.error as any)?.message || 'Verifica que el número de mesa no esté repetido.',
                life: 3500
            });
            return;
        }

        const key = String(numero);
        const basePos = this.planoService.calcularPosicionDefaultMesa(
            key,
            piso,
            Object.values(this.currentPlano.mesas),
            this.currentPlano.elementos
        );

        this.currentPlano.mesas[key] = {
            ...basePos,
            x: pos ? this.clamp(this.round2(pos.x), 0.5, 99.5 - preset.w) : basePos.x,
            y: pos ? this.clamp(this.round2(pos.y), 0.5, 99.5 - preset.h) : basePos.y,
            w: preset.w,
            h: preset.h,
            forma: preset.forma,
            sillas: preset.sillas,
            rotacion: 0
        };

        this.hasUnsavedChanges = true;
        await this.planoService.guardarPlanos(this.planos);
        this.mesasChanged.emit();
        this.seleccionarTarget('mesa', key);

        this.messageService.add({
            severity: 'success',
            summary: `Mesa ${numero} agregada`,
            detail: `Ubicada en el ${piso === '1' ? 'Primer' : 'Segundo'} Piso. Arrástrala para ajustar su posición.`,
            life: 3000
        });
        this.cd.detectChanges();
    }

    aplicarPresetMesa(preset: {
        forma: TipoFormaMesa;
        sillas: number;
        w: number;
        h: number;
    }): void {
        const layout = this.selectedMesaLayout;
        if (!layout) return;
        const rotated = layout.rotacion === 90 && preset.forma === 'rectangular';
        layout.forma = preset.forma;
        layout.sillas = preset.sillas;
        layout.w = rotated ? this.round2(preset.h * 0.65) : preset.w;
        layout.h = rotated ? this.round2(preset.w * 1.45) : preset.h;
        layout.x = this.clamp(layout.x, 0.5, 99.5 - layout.w);
        layout.y = this.clamp(layout.y, 0.5, 99.5 - layout.h);
        this.hasUnsavedChanges = true;
    }

    rotarMesaSeleccionada(): void {
        const layout = this.selectedMesaLayout;
        if (!layout) return;
        layout.rotacion = layout.rotacion === 90 ? 0 : 90;
        // Intercambiar dimensiones considerando proporción ~1.6 del lienzo
        const newW = this.clamp(this.round2(layout.h * 0.64), 9.5, 36);
        const newH = this.clamp(this.round2(layout.w * 1.56), 14, 48);
        layout.w = newW;
        layout.h = newH;
        layout.x = this.clamp(layout.x, 0.5, 99.5 - layout.w);
        layout.y = this.clamp(layout.y, 0.5, 99.5 - layout.h);
        this.hasUnsavedChanges = true;
    }

    async actualizarNumeroMesaSeleccionada(): Promise<void> {
        const mesa = this.selectedMesaObj;
        const layout = this.selectedMesaLayout;
        if (!mesa || !layout || !mesa.idmesa) return;

        const nuevoNum = parseInt(String(this.editMesaNumeroDraft).trim(), 10);
        if (!nuevoNum || isNaN(nuevoNum) || nuevoNum <= 0) {
            this.messageService.add({
                severity: 'warn',
                summary: 'Número inválido',
                detail: 'Ingresa un número entero mayor a 0.',
                life: 3000
            });
            return;
        }

        const oldKey = String(mesa.numero);
        const newKey = String(nuevoNum);
        if (oldKey === newKey) return;

        if (this.estadomesa?.[oldKey]?.value === 1) {
            this.messageService.add({
                severity: 'warn',
                summary: 'Mesa con pedido activo',
                detail: `La Mesa ${oldKey} está ocupada. Cobra o traslada el pedido antes de cambiar su número.`,
                life: 4000
            });
            this.editMesaNumeroDraft = oldKey;
            return;
        }

        const existe = this.mesas.some(
            (m) => String(m.numero) === newKey && m.idmesa !== mesa.idmesa
        );
        if (existe) {
            this.messageService.add({
                severity: 'warn',
                summary: 'Número duplicado',
                detail: `Ya existe una Mesa ${newKey} activa.`,
                life: 3000
            });
            this.editMesaNumeroDraft = oldKey;
            return;
        }

        this.isMutatingMesa = true;
        const res = await this.planoService.actualizarMesa(mesa.idmesa, { numero: nuevoNum });
        this.isMutatingMesa = false;

        if (!res.success) {
            this.messageService.add({
                severity: 'error',
                summary: 'Error al renombrar',
                detail: 'No se pudo actualizar el número de mesa en la base de datos.',
                life: 3500
            });
            return;
        }

        // Migrar entrada del layout al nuevo número
        delete this.currentPlano.mesas[oldKey];
        layout.numero = newKey;
        this.currentPlano.mesas[newKey] = layout;
        this.selectedTarget = { kind: 'mesa', key: newKey };
        this.hasUnsavedChanges = true;
        await this.planoService.guardarPlanos(this.planos);
        this.mesasChanged.emit();

        this.messageService.add({
            severity: 'success',
            summary: 'Mesa actualizada',
            detail: `Ahora se identifica como Mesa ${newKey}.`,
            life: 2500
        });
    }

    async moverMesaAOtroPiso(pisoDestino: '1' | '2'): Promise<void> {
        const mesa = this.selectedMesaObj;
        const layout = this.selectedMesaLayout;
        if (!mesa || !layout || !mesa.idmesa || pisoDestino === this.currentPiso) return;

        this.isMutatingMesa = true;
        const res = await this.planoService.actualizarMesa(mesa.idmesa, {
            piso: Number(pisoDestino)
        });
        this.isMutatingMesa = false;

        if (!res.success) {
            this.messageService.add({
                severity: 'error',
                summary: 'Error al cambiar piso',
                detail: 'No se pudo cambiar el piso de la mesa en Supabase.',
                life: 3500
            });
            return;
        }

        const key = String(mesa.numero);
        delete this.planos[this.currentPiso].mesas[key];

        const nuevaPos = this.planoService.calcularPosicionDefaultMesa(
            key,
            pisoDestino,
            Object.values(this.planos[pisoDestino].mesas),
            this.planos[pisoDestino].elementos
        );
        this.planos[pisoDestino].mesas[key] = {
            ...nuevaPos,
            forma: layout.forma,
            sillas: layout.sillas,
            w: layout.w,
            h: layout.h,
            rotacion: layout.rotacion,
            etiqueta: layout.etiqueta
        };

        this.hasUnsavedChanges = true;
        await this.planoService.guardarPlanos(this.planos);
        this.mesasChanged.emit();
        this.seleccionarPiso(pisoDestino === '2' ? 1 : 0);
        this.seleccionarTarget('mesa', key);

        this.messageService.add({
            severity: 'success',
            summary: `Mesa ${key} movida`,
            detail: `Trasladada al ${pisoDestino === '1' ? 'Primer' : 'Segundo'} Piso.`,
            life: 2500
        });
    }

    confirmarEliminarMesaSeleccionada(): void {
        const mesa = this.selectedMesaObj;
        if (!mesa || !mesa.idmesa) return;
        const key = String(mesa.numero);

        if (this.estadomesa?.[key]?.value === 1) {
            this.messageService.add({
                severity: 'warn',
                summary: 'Mesa ocupada',
                detail: `La Mesa ${key} tiene un pedido activo. Cierra o traslada el pedido antes de quitarla.`,
                life: 4000
            });
            return;
        }

        this.confirmationService.confirm({
            key: 'planoConfirm',
            message: `¿Quitar la Mesa ${key} del plano? Los pedidos históricos de esta mesa se mantendrán intactos.`,
            header: 'Quitar mesa',
            icon: 'pi pi-trash',
            acceptLabel: 'Sí, quitar',
            rejectLabel: 'Cancelar',
            acceptButtonStyleClass: 'p-button-danger',
            accept: async () => {
                this.isMutatingMesa = true;
                const res = await this.planoService.desactivarMesa(mesa.idmesa!);
                this.isMutatingMesa = false;

                if (!res.success) {
                    this.messageService.add({
                        severity: 'error',
                        summary: 'Error',
                        detail: 'No se pudo desactivar la mesa en Supabase.',
                        life: 3500
                    });
                    return;
                }

                delete this.currentPlano.mesas[key];
                this.selectedTarget = null;
                this.hasUnsavedChanges = true;
                await this.planoService.guardarPlanos(this.planos);
                this.mesasChanged.emit();

                this.messageService.add({
                    severity: 'info',
                    summary: `Mesa ${key} quitada`,
                    detail: 'Puedes volver a crearla con el mismo número en cualquier momento.',
                    life: 3000
                });
                this.cd.detectChanges();
            }
        });
    }

    // ─── Acciones sobre Elementos Arquitectónicos ─────────────────────────────

    rotarElementoSeleccionado(): void {
        const el = this.selectedElemento;
        if (!el) return;

        if (el.tipo === 'division') {
            // Intercambiar horizontal <-> vertical manteniendo el centro
            const centerX = el.x + el.w / 2;
            const centerY = el.y + el.h / 2;
            const ratio = 1.62;
            const newW = this.clamp(this.round2(el.h / ratio), 1.4, 96);
            const newH = this.clamp(this.round2(el.w * ratio), 1.4, 96);
            el.w = newW;
            el.h = newH;
            el.x = this.clamp(this.round2(centerX - newW / 2), 0.5, 99.5 - newW);
            el.y = this.clamp(this.round2(centerY - newH / 2), 0.5, 99.5 - newH);
        } else {
            el.rotacion = ((el.rotacion || 0) + 90) % 360;
            const centerX = el.x + el.w / 2;
            const centerY = el.y + el.h / 2;
            const ratio = 1.62;
            const newW = this.clamp(this.round2(el.h / ratio), 7, 94);
            const newH = this.clamp(this.round2(el.w * ratio), 5, 94);
            el.w = newW;
            el.h = newH;
            el.x = this.clamp(this.round2(centerX - newW / 2), 0.5, 99.5 - newW);
            el.y = this.clamp(this.round2(centerY - newH / 2), 0.5, 99.5 - newH);
        }
        this.hasUnsavedChanges = true;
    }

    duplicarElementoSeleccionado(): void {
        const el = this.selectedElemento;
        if (!el) return;

        const copia: ElementoPlano = {
            ...el,
            id: `${el.tipo}-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            x: this.clamp(this.round2(el.x + 3), 0.5, 99.5 - el.w),
            y: this.clamp(this.round2(el.y + 4), 0.5, 99.5 - el.h)
        };
        this.currentPlano.elementos = [...this.currentPlano.elementos, copia];
        this.seleccionarTarget('elemento', copia.id);
        this.hasUnsavedChanges = true;
    }

    eliminarElementoSeleccionado(): void {
        const el = this.selectedElemento;
        if (!el) return;
        this.currentPlano.elementos = this.currentPlano.elementos.filter((e) => e.id !== el.id);
        this.selectedTarget = null;
        this.hasUnsavedChanges = true;
    }

    marcarModificado(): void {
        this.hasUnsavedChanges = true;
    }

    // ─── TrackBy & Utilidades ─────────────────────────────────────────────────

    trackByMesa(_: number, mesa: Mesa): string {
        return `${mesa.idmesa ?? ''}-${mesa.numero}`;
    }

    trackByElemento(_: number, el: ElementoPlano): string {
        return el.id;
    }

    private snap(val: number, step: number): number {
        return Math.round(val / step) * step;
    }

    private clamp(val: number, min: number, max: number): number {
        return Math.max(min, Math.min(max, val));
    }

    private round2(val: number): number {
        return Math.round(val * 100) / 100;
    }
}
