import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ImportsModule } from '../../imports';
import { MessageService, ConfirmationService } from 'primeng/api';
import {
    InventarioService,
    InvUbicacion,
    InvCategoria,
    InvItem,
    InvMovimiento,
    TipoItemInventario,
    TipoMovimientoInventario
} from '../../service/inventario.service';

@Component({
    selector: 'app-inventario',
    standalone: true,
    imports: [CommonModule, FormsModule, ImportsModule],
    templateUrl: './inventario.component.html',
    styleUrls: ['./inventario.component.scss'],
    providers: [MessageService, ConfirmationService]
})
export class InventarioComponent implements OnInit {
    cargando = false;
    guardando = false;
    modoLocal = false;

    // Pestaña activa: 'resumen' | 'insumos' | 'menaje' | 'kardex'
    tabActiva: 'resumen' | 'insumos' | 'menaje' | 'kardex' = 'resumen';

    // Modo de visualización en Insumos y Menaje: 'cards' | 'lista'
    modoVistaMenaje: 'cards' | 'lista' = 'cards';
    modoVistaInsumos: 'cards' | 'lista' = 'cards';
    subiendoImagen = false;
    itemSubiendoFotoRapida: InvItem | null = null;

    ubicaciones: InvUbicacion[] = [];
    categorias: InvCategoria[] = [];
    items: InvItem[] = [];
    movimientos: InvMovimiento[] = [];

    // Filtros Insumos
    busquedaInsumo = '';
    filtroCategoriaInsumo: number | 'todas' = 'todas';
    filtroEstadoInsumo: 'todos' | 'bajo' | 'agotado' | 'ok' = 'todos';

    // Filtros Menaje
    busquedaMenaje = '';
    filtroCategoriaMenaje: number | 'todas' = 'todas';
    filtroUbicacionMenaje: number | 'todas' = 'todas';

    // Filtros Kardex
    busquedaKardex = '';
    filtroTipoMovimiento: TipoMovimientoInventario | 'todos' = 'todos';
    filtroUbicacionKardex: number | 'todas' = 'todas';

    // Ubicación seleccionada en el Resumen para inspección rápida
    ubicacionInspeccionada: InvUbicacion | null = null;

    // Modal Crear / Editar Ítem
    dialogItem = false;
    esEdicionItem = false;
    formItem: Partial<InvItem> = {};
    stockInicialForm: { [idubicacion: number]: number } = {};

    // Modal Registrar Movimiento (Entrada / Salida / Merma / Traslado)
    dialogMovimiento = false;
    itemSeleccionadoMov: InvItem | null = null;
    formMovimiento: {
        iditem: number | null;
        tipo: TipoMovimientoInventario;
        idubicacion_origen: number | null;
        idubicacion_destino: number | null;
        cantidad: number;
        costo_unitario: number;
        motivo: string;
        referencia: string;
        responsable: string;
    } = {
        iditem: null,
        tipo: 'entrada',
        idubicacion_origen: null,
        idubicacion_destino: null,
        cantidad: 1,
        costo_unitario: 0,
        motivo: '',
        referencia: '',
        responsable: ''
    };

    // Modal Conteo Físico Rápido por Ubicación
    dialogConteo = false;
    itemEnConteo: InvItem | null = null;
    conteoCantidades: { [idubicacion: number]: number } = {};
    conteoObservacion = 'Conteo físico de control';
    conteoResponsable = '';

    // Modal Nueva Ubicación / Nueva Categoría
    dialogNuevaUbicacion = false;
    nuevaUbicacionNombre = '';
    nuevaUbicacionDesc = '';

    dialogNuevaCategoria = false;
    nuevaCategoriaNombre = '';
    nuevaCategoriaTipo: 'insumo' | 'menaje' | 'ambos' = 'insumo';

    unidadesDisponibles: string[] = [
        'unidades',
        'sacos',
        'latas',
        'cajas',
        'kg',
        'litros',
        'bidones',
        'paquetes',
        'cientos',
        'docenas',
        'botellas',
        'atados'
    ];

    usuarioActualNombre = 'Administrador';

    constructor(
        private inventarioService: InventarioService,
        private messageService: MessageService,
        private confirmationService: ConfirmationService
    ) {}

    ngOnInit(): void {
        this.obtenerUsuarioActual();
        this.cargarInventario();
    }

    private obtenerUsuarioActual(): void {
        try {
            const raw = localStorage.getItem('currentUser');
            if (raw) {
                const parsed = JSON.parse(raw);
                this.usuarioActualNombre = parsed.nombre || parsed.username || 'Administrador';
            }
        } catch {
            this.usuarioActualNombre = 'Administrador';
        }
    }

    async cargarInventario(): Promise<void> {
        this.cargando = true;
        try {
            const res = await this.inventarioService.cargarTodo();
            this.ubicaciones = res.ubicaciones;
            this.categorias = res.categorias;
            this.items = res.items;
            this.movimientos = res.movimientos;
            this.modoLocal = res.modoLocal;

            if (this.ubicaciones.length > 0 && !this.ubicacionInspeccionada) {
                const salon = this.ubicaciones.find((u) => u.nombre.toLowerCase().includes('salón') || u.nombre.toLowerCase().includes('mesera'));
                this.ubicacionInspeccionada = salon || this.ubicaciones[0];
            } else if (this.ubicacionInspeccionada) {
                this.ubicacionInspeccionada =
                    this.ubicaciones.find((u) => u.idubicacion === this.ubicacionInspeccionada?.idubicacion) || this.ubicaciones[0] || null;
            }
        } finally {
            this.cargando = false;
        }
    }

    // ─── KPIs y Resumen ───────────────────────────────────────────────────────
    get totalItemsInsumos(): number {
        return this.items.filter((i) => i.tipo === 'insumo').length;
    }

    get totalItemsMenaje(): number {
        return this.items.filter((i) => i.tipo === 'menaje').length;
    }

    get totalPiezasMenaje(): number {
        return this.items
            .filter((i) => i.tipo === 'menaje')
            .reduce((acc, i) => acc + (Number(i.stock_total) || 0), 0);
    }

    get itemsEnAlerta(): InvItem[] {
        return this.items.filter((i) => i.estado_stock === 'bajo' || i.estado_stock === 'agotado');
    }

    get valorTotalInventario(): number {
        return this.items.reduce((acc, i) => acc + (Number(i.valor_total) || 0), 0);
    }

    getStockEnUbicacion(item: InvItem, idubicacion: number): number {
        return Number(item.stock_por_ubicacion?.[idubicacion] || 0);
    }

    getTotalPiezasEnUbicacion(idubicacion: number): number {
        return this.items.reduce((acc, it) => acc + this.getStockEnUbicacion(it, idubicacion), 0);
    }

    getItemsConStockEnUbicacion(idubicacion: number): InvItem[] {
        return this.items.filter((it) => this.getStockEnUbicacion(it, idubicacion) > 0);
    }

    seleccionarUbicacionInspeccion(ub: InvUbicacion): void {
        this.ubicacionInspeccionada = ub;
    }

    // ─── Listas Filtradas ─────────────────────────────────────────────────────
    get categoriasInsumo(): InvCategoria[] {
        return this.categorias.filter((c) => c.tipo === 'insumo' || c.tipo === 'ambos');
    }

    get categoriasMenaje(): InvCategoria[] {
        return this.categorias.filter((c) => c.tipo === 'menaje' || c.tipo === 'ambos');
    }

    get insumosFiltrados(): InvItem[] {
        const q = this.busquedaInsumo.trim().toLowerCase();
        return this.items.filter((it) => {
            if (it.tipo !== 'insumo') return false;
            if (this.filtroCategoriaInsumo !== 'todas' && Number(it.idcategoria) !== Number(this.filtroCategoriaInsumo)) {
                return false;
            }
            if (this.filtroEstadoInsumo !== 'todos' && it.estado_stock !== this.filtroEstadoInsumo) {
                return false;
            }
            if (q) {
                const matchNombre = (it.nombre || '').toLowerCase().includes(q);
                const matchCodigo = (it.codigo || '').toLowerCase().includes(q);
                const matchCat = (it.categoria_nombre || '').toLowerCase().includes(q);
                return matchNombre || matchCodigo || matchCat;
            }
            return true;
        });
    }

    get menajeFiltrado(): InvItem[] {
        const q = this.busquedaMenaje.trim().toLowerCase();
        return this.items.filter((it) => {
            if (it.tipo !== 'menaje') return false;
            if (this.filtroCategoriaMenaje !== 'todas' && Number(it.idcategoria) !== Number(this.filtroCategoriaMenaje)) {
                return false;
            }
            if (this.filtroUbicacionMenaje !== 'todas' && this.getStockEnUbicacion(it, Number(this.filtroUbicacionMenaje)) <= 0) {
                return false;
            }
            if (q) {
                const matchNombre = (it.nombre || '').toLowerCase().includes(q);
                const matchCodigo = (it.codigo || '').toLowerCase().includes(q);
                const matchCat = (it.categoria_nombre || '').toLowerCase().includes(q);
                return matchNombre || matchCodigo || matchCat;
            }
            return true;
        });
    }

    get movimientosFiltrados(): InvMovimiento[] {
        const q = this.busquedaKardex.trim().toLowerCase();
        return this.movimientos.filter((m) => {
            if (this.filtroTipoMovimiento !== 'todos' && m.tipo !== this.filtroTipoMovimiento) {
                return false;
            }
            if (
                this.filtroUbicacionKardex !== 'todas' &&
                Number(m.idubicacion_origen) !== Number(this.filtroUbicacionKardex) &&
                Number(m.idubicacion_destino) !== Number(this.filtroUbicacionKardex)
            ) {
                return false;
            }
            if (q) {
                const matchItem = (m.item_nombre || '').toLowerCase().includes(q);
                const matchMotivo = (m.motivo || '').toLowerCase().includes(q);
                const matchResp = (m.responsable || '').toLowerCase().includes(q);
                return matchItem || matchMotivo || matchResp;
            }
            return true;
        });
    }

    // ─── Crear / Editar Ítem ──────────────────────────────────────────────────
    abrirModalNuevoItem(tipoPorDefecto: TipoItemInventario = 'insumo'): void {
        this.esEdicionItem = false;
        const cats = tipoPorDefecto === 'insumo' ? this.categoriasInsumo : this.categoriasMenaje;
        const ubDefault =
            tipoPorDefecto === 'insumo'
                ? this.ubicaciones.find((u) => u.nombre.toLowerCase().includes('almacén'))?.idubicacion
                : this.ubicaciones.find((u) => u.nombre.toLowerCase().includes('cocina'))?.idubicacion;

        this.formItem = {
            codigo: tipoPorDefecto === 'insumo' ? `INS-00${this.totalItemsInsumos + 1}` : `MEN-00${this.totalItemsMenaje + 1}`,
            nombre: '',
            tipo: tipoPorDefecto,
            idcategoria: cats[0]?.idcategoria || null,
            unidad: tipoPorDefecto === 'insumo' ? 'sacos' : 'unidades',
            presentacion: '',
            stock_minimo: tipoPorDefecto === 'insumo' ? 2 : 30,
            costo_unitario: 0,
            idubicacion_principal: ubDefault || (this.ubicaciones[0]?.idubicacion ?? null),
            imagen: null,
            notas: ''
        };

        this.stockInicialForm = {};
        this.ubicaciones.forEach((u) => (this.stockInicialForm[u.idubicacion] = 0));
        this.dialogItem = true;
    }

    abrirModalEditarItem(item: InvItem): void {
        this.esEdicionItem = true;
        this.formItem = { ...item };
        this.stockInicialForm = {};
        this.dialogItem = true;
    }

    onCambioTipoItemForm(): void {
        const cats = this.formItem.tipo === 'insumo' ? this.categoriasInsumo : this.categoriasMenaje;
        this.formItem.idcategoria = cats[0]?.idcategoria || null;
        if (this.formItem.tipo === 'menaje') {
            this.formItem.unidad = 'unidades';
        }
    }

    async onSeleccionarImagenItem(event: any): Promise<void> {
        const file: File | undefined = event?.target?.files?.[0];
        if (!file) return;

        const validTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
        if (!validTypes.includes(file.type)) {
            this.messageService.add({
                severity: 'warn',
                summary: 'Formato no válido',
                detail: 'Seleccione una imagen JPG, PNG, WEBP o GIF.'
            });
            return;
        }

        if (file.size > 5 * 1024 * 1024) {
            this.messageService.add({
                severity: 'warn',
                summary: 'Archivo muy grande',
                detail: 'El tamaño máximo permitido es 5 MB.'
            });
            return;
        }

        this.subiendoImagen = true;
        try {
            const res = await this.inventarioService.subirImagenItem(file);
            if (res.url) {
                this.formItem.imagen = res.url;
                this.messageService.add({
                    severity: 'success',
                    summary: 'Imagen subida',
                    detail: 'La imagen se subió correctamente a Supabase.'
                });
            } else {
                throw res.error || new Error('No se pudo subir la imagen');
            }
        } catch (err: any) {
            this.messageService.add({
                severity: 'error',
                summary: 'Error al subir imagen',
                detail: err?.message || 'Intente nuevamente.'
            });
        } finally {
            this.subiendoImagen = false;
            if (event?.target) {
                event.target.value = '';
            }
        }
    }

    quitarImagenForm(): void {
        this.formItem.imagen = null;
    }

    dispararFotoRapida(item: InvItem, inputEl: HTMLInputElement): void {
        this.itemSubiendoFotoRapida = item;
        inputEl.click();
    }

    async onFotoRapidaSeleccionada(event: any): Promise<void> {
        const file: File | undefined = event?.target?.files?.[0];
        const targetItem = this.itemSubiendoFotoRapida;
        if (!file || !targetItem) return;

        this.subiendoImagen = true;
        try {
            const uploadRes = await this.inventarioService.subirImagenItem(file);
            if (!uploadRes.url) {
                throw uploadRes.error || new Error('No se pudo subir la imagen');
            }

            const saveRes = await this.inventarioService.guardarItem({
                ...targetItem,
                imagen: uploadRes.url
            });

            if (!saveRes.success) {
                throw saveRes.error || new Error('No se pudo actualizar la imagen del ítem');
            }

            this.messageService.add({
                severity: 'success',
                summary: 'Foto actualizada',
                detail: `Se actualizó la imagen de ${targetItem.nombre} en Supabase.`
            });
            await this.cargarInventario();
        } catch (err: any) {
            this.messageService.add({
                severity: 'error',
                summary: 'Error',
                detail: err?.message || 'No se pudo subir la foto.'
            });
        } finally {
            this.subiendoImagen = false;
            this.itemSubiendoFotoRapida = null;
            if (event?.target) {
                event.target.value = '';
            }
        }
    }

    async guardarItem(): Promise<void> {
        if (!this.formItem.nombre || !this.formItem.nombre.trim()) {
            this.messageService.add({
                severity: 'warn',
                summary: 'Campo requerido',
                detail: 'Ingrese el nombre del insumo o menaje.'
            });
            return;
        }

        this.guardando = true;
        try {
            const res = await this.inventarioService.guardarItem(
                this.formItem,
                this.esEdicionItem ? undefined : this.stockInicialForm,
                this.usuarioActualNombre
            );

            if (!res.success) {
                throw res.error || new Error('No se pudo guardar el ítem');
            }

            this.messageService.add({
                severity: 'success',
                summary: this.esEdicionItem ? 'Ítem actualizado' : 'Ítem registrado',
                detail: `${this.formItem.nombre} se guardó correctamente.`
            });
            this.dialogItem = false;
            await this.cargarInventario();
        } catch (err: any) {
            this.messageService.add({
                severity: 'error',
                summary: 'Error',
                detail: err?.message || 'Error al guardar el ítem.'
            });
        } finally {
            this.guardando = false;
        }
    }

    confirmarEliminarItem(item: InvItem): void {
        this.confirmationService.confirm({
            message: `¿Está seguro de eliminar "${item.nombre}" del inventario?`,
            header: 'Confirmar Eliminación',
            icon: 'pi pi-exclamation-triangle',
            acceptLabel: 'Sí, eliminar',
            rejectLabel: 'Cancelar',
            acceptButtonStyleClass: 'p-button-danger',
            accept: async () => {
                const res = await this.inventarioService.eliminarItem(item.iditem!);
                if (res.success) {
                    this.messageService.add({
                        severity: 'success',
                        summary: 'Eliminado',
                        detail: `${item.nombre} fue retirado del catálogo.`
                    });
                    await this.cargarInventario();
                }
            }
        });
    }

    // ─── Movimientos: Entrada, Salida, Merma/Rotura, Traslado ─────────────────
    abrirModalMovimiento(item: InvItem | null, tipo: TipoMovimientoInventario): void {
        const targetItem = item || this.items[0] || null;
        this.itemSeleccionadoMov = targetItem;

        const primeraUbConStock =
            targetItem && this.ubicaciones.find((u) => this.getStockEnUbicacion(targetItem, u.idubicacion) > 0)?.idubicacion;
        const ubPrincipal = targetItem?.idubicacion_principal || this.ubicaciones[0]?.idubicacion || null;

        let origen: number | null = null;
        let destino: number | null = null;

        if (tipo === 'entrada') {
            destino = ubPrincipal;
        } else if (tipo === 'salida' || tipo === 'merma') {
            origen = primeraUbConStock || ubPrincipal;
        } else if (tipo === 'traslado') {
            origen = primeraUbConStock || ubPrincipal;
            const otraUb = this.ubicaciones.find((u) => u.idubicacion !== origen);
            destino = otraUb ? otraUb.idubicacion : null;
        }

        this.formMovimiento = {
            iditem: targetItem?.iditem || null,
            tipo,
            idubicacion_origen: origen,
            idubicacion_destino: destino,
            cantidad: 1,
            costo_unitario: Number(targetItem?.costo_unitario) || 0,
            motivo: '',
            referencia: '',
            responsable: this.usuarioActualNombre
        };

        this.dialogMovimiento = true;
    }

    onCambioItemMovimiento(): void {
        const found = this.items.find((i) => Number(i.iditem) === Number(this.formMovimiento.iditem)) || null;
        this.itemSeleccionadoMov = found;
        if (found) {
            this.formMovimiento.costo_unitario = Number(found.costo_unitario) || 0;
            const primeraUbConStock = this.ubicaciones.find((u) => this.getStockEnUbicacion(found, u.idubicacion) > 0)?.idubicacion;
            const ubPrincipal = found.idubicacion_principal || this.ubicaciones[0]?.idubicacion || null;

            if (this.formMovimiento.tipo === 'entrada') {
                this.formMovimiento.idubicacion_destino = ubPrincipal;
            } else {
                this.formMovimiento.idubicacion_origen = primeraUbConStock || ubPrincipal;
            }
        }
    }

    get stockDisponibleOrigenMov(): number {
        if (!this.itemSeleccionadoMov || !this.formMovimiento.idubicacion_origen) return 0;
        return this.getStockEnUbicacion(this.itemSeleccionadoMov, Number(this.formMovimiento.idubicacion_origen));
    }

    async guardarMovimiento(): Promise<void> {
        const m = this.formMovimiento;
        if (!m.iditem) {
            this.messageService.add({ severity: 'warn', summary: 'Atención', detail: 'Seleccione un ítem.' });
            return;
        }
        if (!m.cantidad || Number(m.cantidad) <= 0) {
            this.messageService.add({ severity: 'warn', summary: 'Atención', detail: 'La cantidad debe ser mayor a 0.' });
            return;
        }

        if (m.tipo === 'entrada' && !m.idubicacion_destino) {
            this.messageService.add({ severity: 'warn', summary: 'Atención', detail: 'Seleccione la ubicación de ingreso.' });
            return;
        }

        if ((m.tipo === 'salida' || m.tipo === 'merma') && !m.idubicacion_origen) {
            this.messageService.add({ severity: 'warn', summary: 'Atención', detail: 'Seleccione la ubicación de salida.' });
            return;
        }

        if (m.tipo === 'traslado') {
            if (!m.idubicacion_origen || !m.idubicacion_destino) {
                this.messageService.add({ severity: 'warn', summary: 'Atención', detail: 'Seleccione ubicación de origen y destino.' });
                return;
            }
            if (Number(m.idubicacion_origen) === Number(m.idubicacion_destino)) {
                this.messageService.add({
                    severity: 'warn',
                    summary: 'Ubicaciones iguales',
                    detail: 'La ubicación de destino debe ser distinta a la de origen.'
                });
                return;
            }
        }

        if (['salida', 'merma', 'traslado'].includes(m.tipo)) {
            const disponible = this.stockDisponibleOrigenMov;
            if (Number(m.cantidad) > disponible) {
                this.messageService.add({
                    severity: 'warn',
                    summary: 'Stock insuficiente en ubicación',
                    detail: `Solo hay ${disponible} ${this.itemSeleccionadoMov?.unidad || ''} disponibles en la ubicación seleccionada.`
                });
                return;
            }
        }

        if (m.tipo === 'merma' && !m.motivo.trim()) {
            this.messageService.add({
                severity: 'warn',
                summary: 'Motivo requerido',
                detail: 'Indique el motivo de la merma o rotura (ej. plato roto en lavado, producto vencido).'
            });
            return;
        }

        this.guardando = true;
        try {
            const motivoFinal =
                m.motivo.trim() ||
                (m.tipo === 'entrada'
                    ? 'Ingreso / compra de reposición'
                    : m.tipo === 'salida'
                      ? 'Salida / consumo operativo'
                      : m.tipo === 'traslado'
                        ? 'Traslado interno entre áreas'
                        : 'Registro de inventario');

            const res = await this.inventarioService.registrarMovimiento({
                iditem: Number(m.iditem),
                tipo: m.tipo,
                idubicacion_origen: ['salida', 'merma', 'traslado'].includes(m.tipo) ? Number(m.idubicacion_origen) : null,
                idubicacion_destino: ['entrada', 'traslado'].includes(m.tipo) ? Number(m.idubicacion_destino) : null,
                cantidad: Number(m.cantidad),
                costo_unitario: Number(m.costo_unitario) || 0,
                motivo: motivoFinal,
                referencia: m.referencia,
                responsable: m.responsable || this.usuarioActualNombre
            });

            if (!res.success) {
                throw res.error || new Error('No se pudo registrar el movimiento');
            }

            this.messageService.add({
                severity: 'success',
                summary: 'Movimiento registrado',
                detail: `Se actualizó el stock de ${this.itemSeleccionadoMov?.nombre}.`
            });
            this.dialogMovimiento = false;
            await this.cargarInventario();
        } catch (err: any) {
            this.messageService.add({
                severity: 'error',
                summary: 'Error',
                detail: err?.message || 'Error al guardar el movimiento.'
            });
        } finally {
            this.guardando = false;
        }
    }

    // ─── Conteo Físico Rápido por Ubicación ───────────────────────────────────
    abrirModalConteoFisico(item: InvItem): void {
        this.itemEnConteo = item;
        this.conteoCantidades = {};
        this.ubicaciones.forEach((u) => {
            this.conteoCantidades[u.idubicacion] = this.getStockEnUbicacion(item, u.idubicacion);
        });
        this.conteoObservacion = 'Conteo físico de control';
        this.conteoResponsable = this.usuarioActualNombre;
        this.dialogConteo = true;
    }

    get totalNuevoConteo(): number {
        return Object.values(this.conteoCantidades).reduce((acc, val) => acc + (Number(val) || 0), 0);
    }

    getDiferenciaConteo(idubicacion: number): number {
        if (!this.itemEnConteo) return 0;
        const actual = this.getStockEnUbicacion(this.itemEnConteo, idubicacion);
        const nuevo = Number(this.conteoCantidades[idubicacion]) || 0;
        return Number((nuevo - actual).toFixed(2));
    }

    async guardarConteoFisico(): Promise<void> {
        if (!this.itemEnConteo) return;
        this.guardando = true;
        try {
            const res = await this.inventarioService.aplicarConteoFisicoUbicaciones(
                this.itemEnConteo,
                this.conteoCantidades,
                this.conteoResponsable || this.usuarioActualNombre,
                this.conteoObservacion || 'Conteo físico de control'
            );

            if (res.error) {
                throw res.error;
            }

            if (res.cambiosAplicados === 0) {
                this.messageService.add({
                    severity: 'info',
                    summary: 'Sin cambios',
                    detail: 'Las cantidades ingresadas coinciden exactamente con el stock actual.'
                });
            } else {
                this.messageService.add({
                    severity: 'success',
                    summary: 'Conteo actualizado',
                    detail: `Se ajustaron ${res.cambiosAplicados} ubicación(es) para ${this.itemEnConteo.nombre}.`
                });
            }

            this.dialogConteo = false;
            await this.cargarInventario();
        } catch (err: any) {
            this.messageService.add({
                severity: 'error',
                summary: 'Error',
                detail: err?.message || 'No se pudo aplicar el conteo físico.'
            });
        } finally {
            this.guardando = false;
        }
    }

    // ─── Crear Ubicación / Categoría adicional ────────────────────────────────
    async guardarNuevaUbicacion(): Promise<void> {
        if (!this.nuevaUbicacionNombre.trim()) return;
        const res = await this.inventarioService.crearUbicacion(this.nuevaUbicacionNombre, this.nuevaUbicacionDesc);
        if (res.success) {
            this.messageService.add({
                severity: 'success',
                summary: 'Ubicación creada',
                detail: `Se agregó "${this.nuevaUbicacionNombre}" al mapa del restaurante.`
            });
            this.nuevaUbicacionNombre = '';
            this.nuevaUbicacionDesc = '';
            this.dialogNuevaUbicacion = false;
            await this.cargarInventario();
        }
    }

    async guardarNuevaCategoria(): Promise<void> {
        if (!this.nuevaCategoriaNombre.trim()) return;
        const res = await this.inventarioService.crearCategoria(this.nuevaCategoriaNombre, this.nuevaCategoriaTipo);
        if (res.success) {
            this.messageService.add({
                severity: 'success',
                summary: 'Categoría creada',
                detail: `Se agregó la categoría "${this.nuevaCategoriaNombre}".`
            });
            this.nuevaCategoriaNombre = '';
            this.dialogNuevaCategoria = false;
            await this.cargarInventario();
        }
    }
}
