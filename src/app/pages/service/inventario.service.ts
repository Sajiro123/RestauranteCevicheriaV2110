import { Injectable } from '@angular/core';
import { SupabaseService } from '../../services/supabase.service';

export type TipoItemInventario = 'insumo' | 'menaje';
export type TipoMovimientoInventario = 'entrada' | 'salida' | 'merma' | 'ajuste' | 'traslado';

export interface InvUbicacion {
    idubicacion: number;
    nombre: string;
    descripcion?: string;
    icono?: string;
    orden: number;
    activo?: boolean;
}

export interface InvCategoria {
    idcategoria: number;
    nombre: string;
    tipo: 'insumo' | 'menaje' | 'ambos';
    icono?: string;
}

export interface InvItem {
    iditem?: number;
    codigo?: string;
    nombre: string;
    tipo: TipoItemInventario;
    idcategoria: number | null;
    categoria_nombre?: string;
    unidad: string;
    presentacion?: string;
    stock_minimo: number;
    costo_unitario: number;
    idubicacion_principal?: number | null;
    ubicacion_principal_nombre?: string;
    imagen?: string | null;
    notas?: string;
    activo?: boolean;
    // Campos calculados en tiempo real
    stock_total?: number;
    stock_por_ubicacion?: { [idubicacion: number]: number };
    valor_total?: number;
    estado_stock?: 'ok' | 'bajo' | 'agotado';
}

export interface InvMovimiento {
    idmovimiento?: number;
    iditem: number;
    item_nombre?: string;
    item_tipo?: TipoItemInventario;
    item_unidad?: string;
    tipo: TipoMovimientoInventario;
    idubicacion_origen?: number | null;
    ubicacion_origen_nombre?: string;
    idubicacion_destino?: number | null;
    ubicacion_destino_nombre?: string;
    cantidad: number;
    costo_unitario?: number;
    motivo?: string | null;
    referencia?: string | null;
    responsable?: string;
    fecha?: string;
    created_at?: string;
}

interface LocalInventarioStore {
    ubicaciones: InvUbicacion[];
    categorias: InvCategoria[];
    items: InvItem[];
    movimientos: InvMovimiento[];
}

@Injectable({
    providedIn: 'root'
})
export class InventarioService {
    public modoLocalFallback = false;
    private readonly LOCAL_STORAGE_KEY = 'willy_inventario_integral_v2';

    constructor(private supabaseService: SupabaseService) {}

    private get client() {
        return this.supabaseService.client;
    }

    private esErrorTablaNoExiste(error: any): boolean {
        if (!error) return false;
        const msg = String(error.message || error.details || '').toLowerCase();
        const code = String(error.code || '');
        return (
            code === '42P01' ||
            code === 'PGRST205' ||
            msg.includes('does not exist') ||
            msg.includes('schema cache') ||
            msg.includes('inv_ubicacion') ||
            msg.includes('inv_item')
        );
    }

    async cargarTodo(): Promise<{
        ubicaciones: InvUbicacion[];
        categorias: InvCategoria[];
        items: InvItem[];
        movimientos: InvMovimiento[];
        modoLocal: boolean;
    }> {
        try {
            const [ubRes, catRes, itemRes, movRes] = await Promise.all([
                this.client.from('inv_ubicacion').select('*').is('deleted', null).order('orden', { ascending: true }),
                this.client.from('inv_categoria').select('*').is('deleted', null).order('nombre', { ascending: true }),
                this.client.from('inv_item').select('*').is('deleted', null).order('nombre', { ascending: true }),
                this.client
                    .from('inv_movimiento')
                    .select('*')
                    .is('deleted', null)
                    .order('fecha', { ascending: false })
                    .limit(500)
            ]);

            if (
                this.esErrorTablaNoExiste(ubRes.error) ||
                this.esErrorTablaNoExiste(catRes.error) ||
                this.esErrorTablaNoExiste(itemRes.error) ||
                this.esErrorTablaNoExiste(movRes.error)
            ) {
                this.modoLocalFallback = true;
                return this.cargarDesdeLocalStore();
            }

            this.modoLocalFallback = false;
            const ubicaciones: InvUbicacion[] = ubRes.data || [];
            const categorias: InvCategoria[] = catRes.data || [];
            const rawItems: InvItem[] = itemRes.data || [];
            const rawMovs: InvMovimiento[] = movRes.data || [];

            return this.enriquecerDatos(ubicaciones, categorias, rawItems, rawMovs, false);
        } catch (err) {
            console.warn('Usando almacenamiento local de respaldo para inventario:', err);
            this.modoLocalFallback = true;
            return this.cargarDesdeLocalStore();
        }
    }

    private enriquecerDatos(
        ubicaciones: InvUbicacion[],
        categorias: InvCategoria[],
        rawItems: InvItem[],
        rawMovs: InvMovimiento[],
        modoLocal: boolean
    ) {
        const ubMap = new Map<number, InvUbicacion>();
        ubicaciones.forEach((u) => ubMap.set(Number(u.idubicacion), u));

        const catMap = new Map<number, InvCategoria>();
        categorias.forEach((c) => catMap.set(Number(c.idcategoria), c));

        // Calcular stock por (iditem, idubicacion) a partir de todos los movimientos activos
        const stockMatrix = new Map<number, { [idubicacion: number]: number }>();
        rawItems.forEach((it) => {
            const initMap: { [idubicacion: number]: number } = {};
            ubicaciones.forEach((u) => (initMap[u.idubicacion] = 0));
            if (it.iditem != null) {
                stockMatrix.set(Number(it.iditem), initMap);
            }
        });

        // Procesar movimientos para calcular el saldo en cada ubicación
        rawMovs.forEach((m) => {
            const itemId = Number(m.iditem);
            if (!stockMatrix.has(itemId)) {
                const initMap: { [idubicacion: number]: number } = {};
                ubicaciones.forEach((u) => (initMap[u.idubicacion] = 0));
                stockMatrix.set(itemId, initMap);
            }
            const itemStock = stockMatrix.get(itemId)!;
            const qty = Number(m.cantidad) || 0;

            if (m.idubicacion_destino && ['entrada', 'ajuste', 'traslado'].includes(m.tipo)) {
                const destId = Number(m.idubicacion_destino);
                itemStock[destId] = Number(((itemStock[destId] || 0) + qty).toFixed(2));
            }
            if (m.idubicacion_origen && ['salida', 'merma', 'ajuste', 'traslado'].includes(m.tipo)) {
                const origId = Number(m.idubicacion_origen);
                itemStock[origId] = Number(((itemStock[origId] || 0) - qty).toFixed(2));
            }
        });

        const itemMap = new Map<number, InvItem>();
        const items: InvItem[] = rawItems.map((it) => {
            const id = Number(it.iditem);
            const porUbicacion = stockMatrix.get(id) || {};
            const stockTotal = Object.values(porUbicacion).reduce((acc, val) => acc + (Number(val) || 0), 0);
            const stockMin = Number(it.stock_minimo) || 0;
            const costo = Number(it.costo_unitario) || 0;

            let estado: 'ok' | 'bajo' | 'agotado' = 'ok';
            if (stockTotal <= 0) {
                estado = 'agotado';
            } else if (stockMin > 0 && stockTotal <= stockMin) {
                estado = 'bajo';
            }

            const enriched: InvItem = {
                ...it,
                stock_minimo: stockMin,
                costo_unitario: costo,
                categoria_nombre: it.idcategoria ? catMap.get(Number(it.idcategoria))?.nombre || 'Sin categoría' : 'Sin categoría',
                ubicacion_principal_nombre: it.idubicacion_principal
                    ? ubMap.get(Number(it.idubicacion_principal))?.nombre || ''
                    : '',
                stock_por_ubicacion: porUbicacion,
                stock_total: Number(stockTotal.toFixed(2)),
                valor_total: Number((Math.max(0, stockTotal) * costo).toFixed(2)),
                estado_stock: estado
            };
            itemMap.set(id, enriched);
            return enriched;
        });

        const movimientos: InvMovimiento[] = rawMovs.map((m) => {
            const item = itemMap.get(Number(m.iditem));
            return {
                ...m,
                cantidad: Number(m.cantidad) || 0,
                costo_unitario: Number(m.costo_unitario) || 0,
                item_nombre: item?.nombre || `Ítem #${m.iditem}`,
                item_tipo: item?.tipo,
                item_unidad: item?.unidad || 'und',
                ubicacion_origen_nombre: m.idubicacion_origen ? ubMap.get(Number(m.idubicacion_origen))?.nombre || '' : '',
                ubicacion_destino_nombre: m.idubicacion_destino ? ubMap.get(Number(m.idubicacion_destino))?.nombre || '' : ''
            };
        });

        return { ubicaciones, categorias, items, movimientos, modoLocal };
    }

    async guardarItem(
        item: Partial<InvItem>,
        stockInicialPorUbicacion?: { [idubicacion: number]: number },
        responsable: string = 'Administrador'
    ): Promise<{ success: boolean; data?: InvItem; error?: any }> {
        const payload = {
            codigo: item.codigo?.trim() || null,
            nombre: (item.nombre || '').trim(),
            tipo: item.tipo || 'insumo',
            idcategoria: item.idcategoria || null,
            unidad: (item.unidad || 'unidades').trim(),
            presentacion: item.presentacion?.trim() || null,
            stock_minimo: Number(item.stock_minimo) || 0,
            costo_unitario: Number(item.costo_unitario) || 0,
            idubicacion_principal: item.idubicacion_principal || null,
            imagen: item.imagen || null,
            notas: item.notas?.trim() || null
        };

        if (this.modoLocalFallback) {
            return this.guardarItemLocal(item.iditem, payload, stockInicialPorUbicacion, responsable);
        }

        if (item.iditem) {
            const { data, error } = await this.client
                .from('inv_item')
                .update({ ...payload, updated_at: new Date().toISOString() })
                .eq('iditem', item.iditem)
                .select()
                .single();
            return { success: !error, data, error };
        } else {
            const { data, error } = await this.client.from('inv_item').insert(payload).select().single();
            if (error || !data) {
                return { success: false, error };
            }

            // Si se indicó stock inicial por ubicación al crear el ítem, registrar movimientos de entrada inicial
            if (stockInicialPorUbicacion) {
                for (const [idUbStr, cant] of Object.entries(stockInicialPorUbicacion)) {
                    const cantidad = Number(cant) || 0;
                    if (cantidad > 0) {
                        await this.registrarMovimiento({
                            iditem: data.iditem,
                            tipo: 'entrada',
                            idubicacion_destino: Number(idUbStr),
                            cantidad,
                            costo_unitario: payload.costo_unitario,
                            motivo: 'Inventario inicial al registrar ítem',
                            responsable
                        });
                    }
                }
            }

            return { success: true, data };
        }
    }

    async eliminarItem(iditem: number): Promise<{ success: boolean; error?: any }> {
        if (this.modoLocalFallback) {
            const store = this.obtenerStoreLocal();
            store.items = store.items.filter((i) => i.iditem !== iditem);
            store.movimientos = store.movimientos.filter((m) => m.iditem !== iditem);
            this.guardarStoreLocal(store);
            return { success: true };
        }

        const { error } = await this.client
            .from('inv_item')
            .update({ deleted: new Date().toISOString() })
            .eq('iditem', iditem);
        return { success: !error, error };
    }

    async registrarMovimiento(mov: Partial<InvMovimiento>): Promise<{ success: boolean; data?: InvMovimiento; error?: any }> {
        const payload = {
            iditem: Number(mov.iditem),
            tipo: mov.tipo!,
            idubicacion_origen: mov.idubicacion_origen ? Number(mov.idubicacion_origen) : null,
            idubicacion_destino: mov.idubicacion_destino ? Number(mov.idubicacion_destino) : null,
            cantidad: Number(mov.cantidad),
            costo_unitario: Number(mov.costo_unitario) || 0,
            motivo: mov.motivo?.trim() || null,
            referencia: mov.referencia?.trim() || null,
            responsable: mov.responsable?.trim() || 'Administrador',
            fecha: mov.fecha || new Date().toISOString()
        };

        if (this.modoLocalFallback) {
            const store = this.obtenerStoreLocal();
            const nextId = store.movimientos.reduce((max, m) => Math.max(max, Number(m.idmovimiento) || 0), 0) + 1;
            const nuevo: InvMovimiento = {
                ...payload,
                idmovimiento: nextId,
                created_at: new Date().toISOString()
            };
            store.movimientos.unshift(nuevo);
            this.guardarStoreLocal(store);
            return { success: true, data: nuevo };
        }

        const { data, error } = await this.client.from('inv_movimiento').insert(payload).select().single();
        return { success: !error, data, error };
    }

    /**
     * Ajusta el stock físico de un ítem en una o varias ubicaciones (Conteo Físico Rápido).
     * Calcula la diferencia contra el stock actual y registra un movimiento de tipo 'ajuste'.
     */
    async aplicarConteoFisicoUbicaciones(
        item: InvItem,
        conteoPorUbicacion: { [idubicacion: number]: number },
        responsable: string,
        observacion: string = 'Conteo físico de control'
    ): Promise<{ cambiosAplicados: number; error?: any }> {
        let cambiosAplicados = 0;
        const stockActualMap = item.stock_por_ubicacion || {};

        for (const [idUbStr, nuevoValorRaw] of Object.entries(conteoPorUbicacion)) {
            const idubicacion = Number(idUbStr);
            const nuevoStock = Math.max(0, Number(nuevoValorRaw) || 0);
            const stockActual = Number(stockActualMap[idubicacion] || 0);
            const diff = Number((nuevoStock - stockActual).toFixed(2));

            if (Math.abs(diff) < 0.001) {
                continue;
            }

            const esIncremento = diff > 0;
            const res = await this.registrarMovimiento({
                iditem: item.iditem!,
                tipo: 'ajuste',
                idubicacion_origen: esIncremento ? null : idubicacion,
                idubicacion_destino: esIncremento ? idubicacion : null,
                cantidad: Math.abs(diff),
                costo_unitario: item.costo_unitario || 0,
                motivo: `${observacion} (Antes: ${stockActual} → Conteo: ${nuevoStock})`,
                responsable
            });

            if (!res.success) {
                return { cambiosAplicados, error: res.error };
            }
            cambiosAplicados++;
        }

        return { cambiosAplicados };
    }

    /**
     * Sube una imagen al bucket público 'inventario' en Supabase Storage
     * y devuelve la URL pública lista para guardar en inv_item.imagen.
     */
    async subirImagenItem(file: File): Promise<{ url: string | null; error?: any }> {
        try {
            const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '');
            const cleanBase = file.name
                .replace(/\.[^/.]+$/, '')
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/^-+|-+$/g, '')
                .substring(0, 40) || 'item';
            const path = `items/${Date.now()}_${cleanBase}.${ext}`;

            if (!this.modoLocalFallback) {
                const { error } = await this.client.storage.from('inventario').upload(path, file, {
                    contentType: file.type || 'image/png',
                    upsert: true
                });

                if (!error) {
                    const { data } = this.client.storage.from('inventario').getPublicUrl(path);
                    if (data?.publicUrl) {
                        return { url: data.publicUrl };
                    }
                } else {
                    console.warn('Fallo subida a bucket inventario, usando base64:', error);
                }
            }

            // Respaldo base64 si falla storage o está en modo local
            const base64 = await this.fileToDataUrl(file);
            return { url: base64 };
        } catch (error) {
            console.error('Error al subir imagen de inventario:', error);
            return { url: null, error };
        }
    }

    private fileToDataUrl(file: File): Promise<string> {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = (e: any) => resolve(e.target.result);
            reader.onerror = (err) => reject(err);
            reader.readAsDataURL(file);
        });
    }

    async crearUbicacion(nombre: string, descripcion: string, icono: string = 'pi pi-map-marker'): Promise<{ success: boolean; error?: any }> {
        if (this.modoLocalFallback) {
            const store = this.obtenerStoreLocal();
            const nextId = store.ubicaciones.reduce((max, u) => Math.max(max, u.idubicacion), 0) + 1;
            store.ubicaciones.push({
                idubicacion: nextId,
                nombre: nombre.trim(),
                descripcion: descripcion.trim(),
                icono,
                orden: nextId
            });
            this.guardarStoreLocal(store);
            return { success: true };
        }

        const { error } = await this.client.from('inv_ubicacion').insert({
            nombre: nombre.trim(),
            descripcion: descripcion.trim() || null,
            icono
        });
        return { success: !error, error };
    }

    async crearCategoria(nombre: string, tipo: 'insumo' | 'menaje' | 'ambos'): Promise<{ success: boolean; error?: any }> {
        if (this.modoLocalFallback) {
            const store = this.obtenerStoreLocal();
            const nextId = store.categorias.reduce((max, c) => Math.max(max, c.idcategoria), 0) + 1;
            store.categorias.push({
                idcategoria: nextId,
                nombre: nombre.trim(),
                tipo
            });
            this.guardarStoreLocal(store);
            return { success: true };
        }

        const { error } = await this.client.from('inv_categoria').insert({
            nombre: nombre.trim(),
            tipo
        });
        return { success: !error, error };
    }

    // ─── Almacenamiento local de respaldo (si aún no se corrió la migración SQL en Supabase) ───
    private cargarDesdeLocalStore() {
        const store = this.obtenerStoreLocal();
        return this.enriquecerDatos(store.ubicaciones, store.categorias, store.items, store.movimientos, true);
    }

    private guardarItemLocal(
        iditem: number | undefined,
        payload: any,
        stockInicialPorUbicacion?: { [idubicacion: number]: number },
        responsable: string = 'Administrador'
    ): { success: boolean; data: InvItem } {
        const store = this.obtenerStoreLocal();
        if (iditem) {
            const idx = store.items.findIndex((i) => i.iditem === iditem);
            if (idx >= 0) {
                store.items[idx] = { ...store.items[idx], ...payload };
                this.guardarStoreLocal(store);
                return { success: true, data: store.items[idx] };
            }
        }

        const nextId = store.items.reduce((max, i) => Math.max(max, Number(i.iditem) || 0), 0) + 1;
        const nuevoItem: InvItem = {
            iditem: nextId,
            ...payload
        };
        store.items.push(nuevoItem);

        if (stockInicialPorUbicacion) {
            let nextMovId = store.movimientos.reduce((max, m) => Math.max(max, Number(m.idmovimiento) || 0), 0) + 1;
            for (const [idUbStr, cant] of Object.entries(stockInicialPorUbicacion)) {
                const cantidad = Number(cant) || 0;
                if (cantidad > 0) {
                    store.movimientos.unshift({
                        idmovimiento: nextMovId++,
                        iditem: nextId,
                        tipo: 'entrada',
                        idubicacion_origen: null,
                        idubicacion_destino: Number(idUbStr),
                        cantidad,
                        costo_unitario: payload.costo_unitario,
                        motivo: 'Inventario inicial al registrar ítem',
                        responsable,
                        fecha: new Date().toISOString()
                    });
                }
            }
        }

        this.guardarStoreLocal(store);
        return { success: true, data: nuevoItem };
    }

    private obtenerStoreLocal(): LocalInventarioStore {
        try {
            const raw = localStorage.getItem(this.LOCAL_STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && Array.isArray(parsed.ubicaciones) && Array.isArray(parsed.items)) {
                    return parsed;
                }
            }
        } catch {}

        const seed = this.crearSemillaInicial();
        this.guardarStoreLocal(seed);
        return seed;
    }

    private guardarStoreLocal(store: LocalInventarioStore): void {
        try {
            localStorage.setItem(this.LOCAL_STORAGE_KEY, JSON.stringify(store));
        } catch {}
    }

    private crearSemillaInicial(): LocalInventarioStore {
        const ubicaciones: InvUbicacion[] = [
            { idubicacion: 1, nombre: 'Segundo Piso (Almacén)', descripcion: 'Almacén en el segundo piso: sacos, cajas, abarrotes y reservas de menaje', icono: 'pi pi-box', orden: 1 },
            { idubicacion: 2, nombre: 'Cocina', descripcion: 'Área de cocina: platos para emplatar, ollas, utensilios e insumos del día', icono: 'pi pi-compass', orden: 2 },
            { idubicacion: 3, nombre: 'Salón (Mesera)', descripcion: 'Estación de mesera: cubiertos, vasos, platos de apoyo y trapos', icono: 'pi pi-users', orden: 3 },
            { idubicacion: 4, nombre: 'Barra', descripcion: 'Área de barra y bebidas: vasos, jarras, gaseosas, cervezas y licores', icono: 'pi pi-sparkles', orden: 4 }
        ];

        const categorias: InvCategoria[] = [
            { idcategoria: 1, nombre: 'Abarrotes y Granos', tipo: 'insumo' },
            { idcategoria: 2, nombre: 'Lácteos y Derivados', tipo: 'insumo' },
            { idcategoria: 3, nombre: 'Aceites, Salsas y Condimentos', tipo: 'insumo' },
            { idcategoria: 4, nombre: 'Pescados y Mariscos', tipo: 'insumo' },
            { idcategoria: 5, nombre: 'Verduras, Tubérculos y Cítricos', tipo: 'insumo' },
            { idcategoria: 6, nombre: 'Bebidas y Refrescos', tipo: 'insumo' },
            { idcategoria: 7, nombre: 'Descartables y Empaques', tipo: 'insumo' },
            { idcategoria: 8, nombre: 'Limpieza y Aseo', tipo: 'insumo' },
            { idcategoria: 9, nombre: 'Vajilla (Platos y Fuentes)', tipo: 'menaje' },
            { idcategoria: 10, nombre: 'Cubiertos', tipo: 'menaje' },
            { idcategoria: 11, nombre: 'Cristalería (Vasos y Jarras)', tipo: 'menaje' },
            { idcategoria: 12, nombre: 'Textiles y Trapos', tipo: 'menaje' },
            { idcategoria: 13, nombre: 'Utensilios de Cocina', tipo: 'menaje' }
        ];

        return { ubicaciones, categorias, items: [], movimientos: [] };
    }
}
