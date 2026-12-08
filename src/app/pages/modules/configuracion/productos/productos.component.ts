import { CommonModule } from '@angular/common';
import { Component, ViewChild, Output, EventEmitter } from '@angular/core';
import { FormBuilder, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { ImportsModule } from '../../../imports';
import { ConfirmationService, MessageService } from 'primeng/api';
import { SupabaseService } from '../../../../services/supabase.service';
import { CartaClienteService } from '../../../service/carta-cliente.service';
import { Table } from 'primeng/table';

@Component({
    selector: 'app-productos',
    imports: [CommonModule, FormsModule, ReactiveFormsModule, ImportsModule],
    templateUrl: './productos.component.html',
    styleUrl: './productos.component.scss',
    providers: [MessageService, ConfirmationService]
})
export class ProductosComponent {
    @ViewChild('dt') dt!: Table;
    @Output() backToMain = new EventEmitter<void>();

    productos: any[] = [];
    categorias: any[] = [];
    tiposCarta: Array<{ idproducto: number; nombre: string }> = [];
    productoDialog: boolean = false;
    producto: any = {};
    submitted: boolean = false;
    selectedProductos: any[] = [];
    productoForm: FormGroup;
    isEditing: boolean = false;
    selectedCategory: any = null;
    filterChatbotOnly: boolean = false;
    filteredProductos: any[] = [];
    loading: boolean = false;
    searchTerm: string = '';
    subiendoImagen: boolean = false;
    subiendoModelo3d: boolean = false;
    mostrarNuevaCategoria: boolean = false;
    nuevaCategoriaNombre: string = '';
    creandoCategoria: boolean = false;

    constructor(
        private supabaseService: SupabaseService,
        private cartaService: CartaClienteService,
        private messageService: MessageService,
        private confirmationService: ConfirmationService,
        private fb: FormBuilder
    ) {
        this.productoForm = this.fb.group({
            nombre: ['', [Validators.required, Validators.minLength(2)]],
            preciounitario: [0, [Validators.required, Validators.min(0)]],
            idcategoria: ['', Validators.required],
            idtipoproducto: [null],
            acronimo: ['', [Validators.required, Validators.maxLength(20)]],
            numero_carta: [null, [Validators.min(0)]],
            en_chatbot: [false],
            imagen: [''],
            descripcion_carta: [''],
            modelo_3d_url: [''],
            mostrar_en_carta: [true],
            disponible_hoy: [true]
        });
    }

    getImagenValida(imagen: any): string | null {
        return this.cartaService.normalizarUrlImagen(imagen);
    }

    async onSeleccionarImagenPlato(event: Event): Promise<void> {
        const input = event.target as HTMLInputElement;
        const file = input?.files?.[0];
        if (!file) return;
        this.subiendoImagen = true;
        try {
            const { url, viaStorage } = await this.cartaService.subirImagenPlato(file, this.producto?.idproducto);
            this.productoForm.patchValue({ imagen: url });

            // Si estamos editando un plato existente, persistir inmediatamente la foto para evitar perderla si se cierra el modal
            if (this.isEditing && this.producto?.idproducto) {
                const { error: saveImgErr } = await this.supabaseService.client
                    .from('producto')
                    .update({ imagen: url })
                    .eq('idproducto', this.producto.idproducto);
                if (!saveImgErr) {
                    this.producto.imagen = url;
                    const idx = this.productos.findIndex((p) => p.idproducto === this.producto.idproducto);
                    if (idx !== -1) this.productos[idx].imagen = url;
                }
            }

            this.messageService.add({
                severity: 'success',
                summary: 'Foto guardada',
                detail: viaStorage
                    ? 'Imagen optimizada, subida y vinculada al plato.'
                    : 'Imagen optimizada y lista para el plato.',
                life: 2800
            });
        } catch (err: any) {
            this.messageService.add({
                severity: 'error',
                summary: 'Error al subir foto',
                detail: err?.message || 'No se pudo procesar la imagen seleccionada.',
                life: 4000
            });
        } finally {
            this.subiendoImagen = false;
            if (input) input.value = '';
        }
    }

    quitarImagenPlato(): void {
        this.productoForm.patchValue({ imagen: '' });
    }

    async onSeleccionarModelo3d(event: Event): Promise<void> {
        const input = event.target as HTMLInputElement;
        const file = input?.files?.[0];
        if (!file) return;
        this.subiendoModelo3d = true;
        try {
            const res = await this.cartaService.subirModelo3dPlato(file, this.producto?.idproducto);
            if (!res.success || !res.url) {
                throw new Error(res.error || 'No se pudo subir el modelo 3D.');
            }
            this.productoForm.patchValue({ modelo_3d_url: res.url });

            if (this.isEditing && this.producto?.idproducto) {
                const { error: save3dErr } = await this.supabaseService.client
                    .from('producto')
                    .update({ modelo_3d_url: res.url })
                    .eq('idproducto', this.producto.idproducto);
                if (!save3dErr) {
                    this.producto.modelo_3d_url = res.url;
                    const idx = this.productos.findIndex((p) => p.idproducto === this.producto.idproducto);
                    if (idx !== -1) this.productos[idx].modelo_3d_url = res.url;
                }
            }

            this.messageService.add({
                severity: 'success',
                summary: 'Modelo 3D guardado',
                detail: 'Archivo .glb vinculado y listo para visualizarse en 3D real en la carta QR.',
                life: 3200
            });
        } catch (err: any) {
            this.messageService.add({
                severity: 'warn',
                summary: 'Modelo 3D',
                detail: err?.message || 'No se pudo subir el archivo .glb.',
                life: 4500
            });
        } finally {
            this.subiendoModelo3d = false;
            if (input) input.value = '';
        }
    }

    // Métricas para los KPI cards
    get totalProductos(): number {
        return this.productos.length;
    }

    get totalCategorias(): number {
        return this.categorias.length;
    }

    get totalEnChatbot(): number {
        return this.productos.filter(p => !!p.en_chatbot).length;
    }

    get precioPromedio(): number {
        if (this.productos.length === 0) return 0;
        const sum = this.productos.reduce((acc, p) => acc + (Number(p.preciounitario) || 0), 0);
        return sum / this.productos.length;
    }

    goBack() {
        this.backToMain.emit();
    }

    ngOnInit(): void {
        this.loadProductos();
        this.loadCategorias();
    }

    async loadProductos() {
        this.loading = true;
        try {
            const { data, error } = await this.supabaseService.client
                .from('producto')
                .select(
                    `
                    *,
                    categoria:idcategoria(nombre)
                `
                )
                .is('deleted', null)
                .not('preciounitario', 'is', null)
                .order('numero_carta');

            if (error) throw error;
            this.productos = (data || []).map(p => ({
                ...p,
                en_chatbot: !!p.en_chatbot
            }));
            this.filterProductos();
        } catch (error) {
            console.error('Error loading productos:', error);
            this.messageService.add({
                severity: 'error',
                summary: 'Error',
                detail: 'Error al cargar productos'
            });
        } finally {
            this.loading = false;
        }
    }

    onCategoryChange() {
        this.filterProductos();
    }

    clearCategoryFilter() {
        this.selectedCategory = null;
        this.filterChatbotOnly = false;
        this.filterProductos();
    }

    toggleChatbotFilter() {
        this.filterChatbotOnly = !this.filterChatbotOnly;
        this.filterProductos();
    }

    selectCategoryChip(cat: any) {
        if (this.selectedCategory && this.selectedCategory.idcategoria === cat?.idcategoria) {
            this.selectedCategory = null;
        } else {
            this.selectedCategory = cat;
        }
        this.filterProductos();
    }

    getCategoryCount(idcategoria: number): number {
        return this.productos.filter(p => p.idcategoria === idcategoria).length;
    }

    toggleCategoryFilter() {
        if (this.selectedCategory) {
            this.selectedCategory = null;
        } else if (this.categorias.length > 0) {
            this.selectedCategory = this.categorias[0];
        }
        this.filterProductos();
    }

    onSearch(event: Event) {
        this.searchTerm = (event.target as HTMLInputElement).value;
        this.filterProductos();
    }

    filterProductos() {
        let list = [...this.productos];

        if (this.selectedCategory) {
            list = list.filter(producto =>
                producto.idcategoria === this.selectedCategory.idcategoria
            );
        }

        if (this.filterChatbotOnly) {
            list = list.filter(producto => !!producto.en_chatbot);
        }

        if (this.searchTerm) {
            const term = this.searchTerm.toLowerCase().trim();
            list = list.filter(p =>
                (p.nombre || '').toLowerCase().includes(term) ||
                (p.acronimo || '').toLowerCase().includes(term) ||
                (p.categoria?.nombre || '').toLowerCase().includes(term) ||
                String(p.numero_carta || '').includes(term) ||
                String(p.codigo || '').includes(term)
            );
        }

        this.filteredProductos = list;
    }

    async loadCategorias() {
        try {
            const [{ data, error }, { data: padresData }] = await Promise.all([
                this.supabaseService.client.from('categoria').select('*').is('deleted', null).order('nombre'),
                this.supabaseService.client
                    .from('producto')
                    .select('idproducto, nombre')
                    .is('deleted', null)
                    .is('preciounitario', null)
                    .order('idproducto')
            ]);

            if (error) throw error;
            this.categorias = data || [];
            this.tiposCarta = (padresData || []).map((t: any) => ({
                idproducto: Number(t.idproducto),
                nombre: String(t.nombre || '').trim()
            }));
        } catch (error) {
            console.error('Error loading categorias:', error);
            this.messageService.add({
                severity: 'error',
                summary: 'Error',
                detail: 'Error al cargar categorías'
            });
        }
    }

    async crearCategoriaRapida(): Promise<void> {
        const nombre = (this.nuevaCategoriaNombre || '').trim();
        if (nombre.length < 2) {
            this.messageService.add({ severity: 'warn', summary: 'Aviso', detail: 'Escribe un nombre válido de categoría.' });
            return;
        }
        const existente = this.categorias.find(
            (c) => String(c.nombre || '').trim().toLowerCase() === nombre.toLowerCase()
        );
        if (existente) {
            this.productoForm.patchValue({ idcategoria: existente.idcategoria });
            this.mostrarNuevaCategoria = false;
            this.nuevaCategoriaNombre = '';
            return;
        }

        this.creandoCategoria = true;
        try {
            const { data, error } = await this.supabaseService.client
                .from('categoria')
                .insert({ nombre })
                .select()
                .single();

            if (error) throw error;
            await this.loadCategorias();
            if (data?.idcategoria) {
                this.productoForm.patchValue({ idcategoria: data.idcategoria });
            }
            this.nuevaCategoriaNombre = '';
            this.mostrarNuevaCategoria = false;
            this.messageService.add({
                severity: 'success',
                summary: 'Categoría creada',
                detail: `"${nombre}" ya está disponible en POS y Carta QR.`,
                life: 2800
            });
        } catch (err: any) {
            this.messageService.add({
                severity: 'error',
                summary: 'Error',
                detail: err?.message || 'No se pudo crear la categoría.'
            });
        } finally {
            this.creandoCategoria = false;
        }
    }

    openNew() {
        this.producto = {};
        this.productoForm.reset({
            nombre: '',
            preciounitario: 0,
            idcategoria: '',
            idtipoproducto: null,
            acronimo: '',
            numero_carta: null,
            en_chatbot: false,
            imagen: '',
            descripcion_carta: '',
            modelo_3d_url: '',
            mostrar_en_carta: true,
            disponible_hoy: true
        });
        this.submitted = false;
        this.isEditing = false;
        this.productoDialog = true;
    }

    editProducto(producto: any) {
        this.producto = { ...producto };
        this.productoForm.patchValue({
            numero_carta: producto.numero_carta,
            nombre: producto.nombre,
            preciounitario: producto.preciounitario,
            idcategoria: producto.idcategoria,
            idtipoproducto: producto.idtipoproducto ?? null,
            acronimo: producto.acronimo,
            en_chatbot: !!producto.en_chatbot,
            imagen: this.getImagenValida(producto.imagen) || '',
            descripcion_carta: producto.descripcion_carta || '',
            modelo_3d_url: producto.modelo_3d_url || '',
            mostrar_en_carta: producto.mostrar_en_carta !== false,
            disponible_hoy: producto.disponible_hoy !== false
        });
        this.isEditing = true;
        this.productoDialog = true;
    }

    deleteProducto(producto: any) {
        const now = new Date();
        const fechaPeru = now.toLocaleDateString('en-CA', {
            timeZone: 'America/Lima'
        });

        this.confirmationService.confirm({
            message: `¿Está seguro de eliminar el producto ${producto.nombre}?`,
            header: 'Confirmar',
            icon: 'pi pi-exclamation-triangle',
            accept: async () => {
                try {
                    const { error } = await this.supabaseService.client.from('producto').update({ deleted: 1 }).eq('idproducto', producto.idproducto);

                    if (error) throw error;

                    this.messageService.add({
                        severity: 'success',
                        summary: 'Exitoso',
                        detail: 'Producto eliminado',
                        life: 3000
                    });
                    this.loadProductos();
                } catch (error) {
                    console.error('Error deleting producto:', error);
                    this.messageService.add({
                        severity: 'error',
                        summary: 'Error',
                        detail: 'Error al eliminar producto'
                    });
                }
            }
        });
    }

    async toggleChatbot(producto: any) {
        const nuevoEstado = !producto.en_chatbot;
        const anteriorEstado = producto.en_chatbot;

        // Optimistic UI update
        producto.en_chatbot = nuevoEstado;

        try {
            const { error } = await this.supabaseService.client
                .from('producto')
                .update({ en_chatbot: nuevoEstado })
                .eq('idproducto', producto.idproducto);

            if (error) {
                producto.en_chatbot = anteriorEstado;
                throw error;
            }

            this.messageService.add({
                severity: nuevoEstado ? 'success' : 'info',
                summary: nuevoEstado ? 'Carta WhatsApp' : 'Quitado de WhatsApp',
                detail: `"${producto.nombre}" ${nuevoEstado ? 'activado para vender en Chatbot' : 'desactivado del Chatbot'}.`,
                life: 2500
            });
        } catch (error: any) {
            console.error('Error actualizando estado en_chatbot:', error);
            this.messageService.add({
                severity: 'error',
                summary: 'Error al cambiar estado',
                detail: error.message || 'No se pudo actualizar el producto. Verifique que la columna en_chatbot exista en Supabase.'
            });
        }
    }

    async saveProducto() {
        this.submitted = true;

        if (this.productoForm.valid) {
            const formData = this.productoForm.value;

            try {
                const basePayload: any = {
                    nombre: formData.nombre,
                    preciounitario: formData.preciounitario,
                    idcategoria: formData.idcategoria,
                    idtipoproducto: formData.idtipoproducto || null,
                    acronimo: formData.acronimo,
                    numero_carta: formData.numero_carta,
                    en_chatbot: !!formData.en_chatbot,
                    imagen: formData.imagen || null
                };

                const extendedPayload: any = {
                    ...basePayload,
                    descripcion_carta: (formData.descripcion_carta || '').trim() || null,
                    modelo_3d_url: (formData.modelo_3d_url || '').trim() || null,
                    mostrar_en_carta: formData.mostrar_en_carta !== false,
                    disponible_hoy: formData.disponible_hoy !== false
                };

                const persist = async (payloadToSave: any) => {
                    if (this.isEditing) {
                        return this.supabaseService.client
                            .from('producto')
                            .update(payloadToSave)
                            .eq('idproducto', this.producto.idproducto);
                    }
                    return this.supabaseService.client.from('producto').insert(payloadToSave);
                };

                let { error } = await persist(extendedPayload);

                // Si aún no se ejecutó la migración SQL de columnas de Carta QR, reintentar con payload base + imagen
                if (error && this.cartaService.isMissingRelationError(error)) {
                    const retry = await persist(basePayload);
                    error = retry.error;
                }

                if (error) throw error;

                this.messageService.add({
                    severity: 'success',
                    summary: 'Exitoso',
                    detail: this.isEditing ? 'Producto actualizado' : 'Producto creado',
                    life: 3000
                });

                this.productoDialog = false;
                this.loadProductos();
            } catch (error: any) {
                console.error('Error saving producto:', error);
                this.messageService.add({
                    severity: 'error',
                    summary: 'Error',
                    detail: error.message || 'Error al guardar producto'
                });
            }
        } else {
            const invalidFields = [];
            for (const name in this.productoForm.controls) {
                if (this.productoForm.controls[name].invalid) {
                    invalidFields.push(name);
                    console.log(`Field ${name} is invalid:`, this.productoForm.controls[name].errors);
                }
            }
            this.messageService.add({
                severity: 'warn',
                summary: 'Campos Inválidos',
                detail: `Por favor revise los campos: ${invalidFields.join(', ')}`
            });
        }
    }

    hideDialog() {
        this.productoDialog = false;
        this.submitted = false;
    }

    onGlobalFilter(table: Table, event: Event) {
        table.filterGlobal((event.target as HTMLInputElement).value, 'contains');
    }

    getCategoriaName(idcategoria: number): string {
        const categoria = this.categorias.find((c) => c.idcategoria === idcategoria);
        return categoria ? categoria.nombre : '';
    }
}
