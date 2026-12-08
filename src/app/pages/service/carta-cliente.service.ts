import { Injectable } from '@angular/core';
import { Subject } from 'rxjs';
import {
    ConfigCartaCliente,
    ItemSolicitudMesa,
    MesaQrInfo,
    PlatoCarta,
    SeccionCarta,
    SolicitudPedidoMesa,
    SugerenciaBuzon
} from '../../model/CartaCliente';
import { SupabaseService } from '../../services/supabase.service';
import { PedidoService } from './pedido.service';

const DEFAULT_CONFIG: ConfigCartaCliente = {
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

const STORAGE_BUCKET = 'platos-carta';
const LOCAL_CONFIG_KEY = 'willy_config_carta_cliente_v1';
const LOGO_CACHE_KEY = 'willy_empresa_logo_cache_v1';
const LOGO_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 horas

@Injectable({
    providedIn: 'root'
})
export class CartaClienteService {
    public readonly solicitudAceptada$ = new Subject<{ solicitud: SolicitudPedidoMesa; idpedido: number }>();

    private readonly INTERNAL_HIDDEN_NAMES = new Set(['taper', 'consumo de alimentos y bebidas']);

    constructor(
        private supabaseService: SupabaseService,
        private pedidoService: PedidoService
    ) {}

    // ─── Helpers ────────────────────────────────────────────────────────────────

    isMissingRelationError(error: any): boolean {
        const msg = String(error?.message || '').toLowerCase();
        const code = String(error?.code || '');
        return (
            error?.status === 404 ||
            code === 'PGRST205' ||
            code === '42P01' ||
            code === '42703' ||
            msg.includes('could not find the table') ||
            msg.includes('does not exist')
        );
    }

    /** Determina si una cadena de imagen es utilizable en el navegador (URL pública o Data URL). */
    normalizarUrlImagen(raw: any): string | null {
        if (!raw || typeof raw !== 'string') return null;
        const val = raw.trim();
        if (!val) return null;
        if (val.startsWith('http://') || val.startsWith('https://') || val.startsWith('data:image/') || val.startsWith('assets/')) {
            return val;
        }
        return null;
    }

    /** Código determinístico de respaldo por si aún no se ejecutó el ALTER TABLE mesa.codigo_qr. */
    generarCodigoQrFallback(numeroMesa: string, idmesa?: number): string {
        const seed = `willy-${idmesa || 0}-${String(numeroMesa).trim()}`;
        let hash = 2166136261;
        for (let i = 0; i < seed.length; i++) {
            hash ^= seed.charCodeAt(i);
            hash = Math.imul(hash, 16777619);
        }
        return (hash >>> 0).toString(16).toUpperCase().padStart(8, '0').slice(0, 8);
    }

    construirUrlMesaQr(origin: string, numeroMesa: string, codigoQr: string): string {
        const base = (origin || (typeof window !== 'undefined' ? window.location.origin : '')).replace(/\/+$/, '');
        return `${base}/carta?mesa=${encodeURIComponent(String(numeroMesa).trim())}&k=${encodeURIComponent(codigoQr)}`;
    }

    construirCadenaWifiQr(config: ConfigCartaCliente): string {
        const ssid = (config.wifi_ssid || '').replace(/([\\;,:"])/g, '\\$1');
        const pass = (config.wifi_password || '').replace(/([\\;,:"])/g, '\\$1');
        const tipo = config.wifi_tipo || 'WPA';
        if (tipo === 'nopass' || !pass) {
            return `WIFI:T:nopass;S:${ssid};;`;
        }
        return `WIFI:T:${tipo};S:${ssid};P:${pass};;`;
    }

    // ─── Caché de Logo y Configuración Pública ──────────────────────────────────

    private leerLogoCache(ignorarExpiracion: boolean = false): string | null {
        try {
            const raw = localStorage.getItem(LOGO_CACHE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            if (!parsed?.logo || typeof parsed.logo !== 'string') return null;
            if (!ignorarExpiracion && Date.now() - Number(parsed.ts || 0) > LOGO_CACHE_TTL_MS) {
                return null;
            }
            return this.normalizarUrlImagen(parsed.logo);
        } catch {
            return null;
        }
    }

    private comprimirLogoParaCache(rawLogo: string, maxDimension: number = 280): Promise<string> {
        if (!rawLogo.startsWith('data:image/') || rawLogo.length <= 45000) {
            return Promise.resolve(rawLogo);
        }
        return new Promise((resolve) => {
            if (typeof document === 'undefined' || typeof Image === 'undefined') {
                resolve(rawLogo);
                return;
            }
            const img = new Image();
            img.onload = () => {
                try {
                    let width = img.naturalWidth || img.width || maxDimension;
                    let height = img.naturalHeight || img.height || maxDimension;
                    if (width > maxDimension || height > maxDimension) {
                        if (width >= height) {
                            height = Math.max(1, Math.round((height * maxDimension) / width));
                            width = maxDimension;
                        } else {
                            width = Math.max(1, Math.round((width * maxDimension) / height));
                            height = maxDimension;
                        }
                    }
                    const canvas = document.createElement('canvas');
                    canvas.width = width;
                    canvas.height = height;
                    const ctx = canvas.getContext('2d');
                    if (!ctx) {
                        resolve(rawLogo);
                        return;
                    }
                    ctx.clearRect(0, 0, width, height);
                    ctx.drawImage(img, 0, 0, width, height);
                    const webp = canvas.toDataURL('image/webp', 0.9);
                    if (webp.startsWith('data:image/webp') && webp.length < rawLogo.length) {
                        resolve(webp);
                        return;
                    }
                    const png = canvas.toDataURL('image/png');
                    resolve(png.length < rawLogo.length ? png : rawLogo);
                } catch {
                    resolve(rawLogo);
                }
            };
            img.onerror = () => resolve(rawLogo);
            img.src = rawLogo;
        });
    }

    private async guardarLogoCache(rawLogo: string | null): Promise<string | null> {
        const valid = this.normalizarUrlImagen(rawLogo);
        if (!valid) return null;
        const optimized = await this.comprimirLogoParaCache(valid);
        try {
            localStorage.setItem(
                LOGO_CACHE_KEY,
                JSON.stringify({ logo: optimized, ts: Date.now() })
            );
        } catch {
            // Si excede cuota localStorage, no bloquear el renderizado
        }
        return optimized;
    }

    /** Lectura síncrona instantánea para mostrar logo y portada sin parpadeos al abrir la carta. */
    leerConfigLocalSync(): { config: ConfigCartaCliente; empresaLogo: string | null } {
        return {
            config: this.leerConfigLocalFallback(DEFAULT_CONFIG.nombre_local, ''),
            empresaLogo: this.leerLogoCache(true)
        };
    }

    async obtenerConfigCarta(forceRefreshLogo: boolean = false): Promise<{ config: ConfigCartaCliente; empresaLogo: string | null; tablaLista: boolean }> {
        const cachedFreshLogo = forceRefreshLogo ? null : this.leerLogoCache(false);
        let empresaLogo: string | null = cachedFreshLogo || this.leerLogoCache(true);
        let empresaNombre = DEFAULT_CONFIG.nombre_local;
        let empresaCelular = '';
        let empresaFondoCarta = '';

        try {
            // Si el logo ya está en caché vigente, evitar descargar >1 MB de imagen base64 en móvil
            const colsConFondo = cachedFreshLogo ? 'nombre_empresa, celular, fondo_carta' : 'nombre_empresa, imagen, celular, fondo_carta';
            let { data: empData, error: empErr } = await this.supabaseService.client.from('empresa').select(colsConFondo).limit(1);

            if (empErr && this.isMissingRelationError(empErr)) {
                const colsSinFondo = cachedFreshLogo ? 'nombre_empresa, celular' : 'nombre_empresa, imagen, celular';
                const retry = await this.supabaseService.client.from('empresa').select(colsSinFondo).limit(1);
                empData = retry.data as any;
            }

            if (empData && empData.length > 0) {
                const row: any = empData[0];
                empresaNombre = row.nombre_empresa || empresaNombre;
                empresaCelular = row.celular || '';
                empresaFondoCarta = this.normalizarUrlImagen(row.fondo_carta) || '';
                if (!cachedFreshLogo && row.imagen) {
                    const freshLogo = await this.guardarLogoCache(row.imagen);
                    if (freshLogo) empresaLogo = freshLogo;
                }
            }
        } catch {
            // ignore empresa lookup errors
        }

        try {
            const { data, error } = await this.supabaseService.client
                .from('config_carta_cliente')
                .select('*')
                .eq('id', 1)
                .maybeSingle();

            if (error) {
                if (this.isMissingRelationError(error)) {
                    const fallback = this.leerConfigLocalFallback(empresaNombre, empresaCelular);
                    if (empresaFondoCarta) fallback.portada_url = empresaFondoCarta;
                    return {
                        config: fallback,
                        empresaLogo,
                        tablaLista: false
                    };
                }
                throw error;
            }

            if (data) {
                const merged: ConfigCartaCliente = {
                    ...DEFAULT_CONFIG,
                    ...data,
                    nombre_local: data.nombre_local || empresaNombre,
                    whatsapp_numero: data.whatsapp_numero || empresaCelular,
                    portada_url: empresaFondoCarta || this.normalizarUrlImagen(data.portada_url) || ''
                };
                this.guardarConfigLocal(merged);
                return { config: merged, empresaLogo, tablaLista: true };
            }
        } catch (err) {
            console.warn('[CartaCliente] Usando configuración de respaldo:', err);
        }

        const fallback = this.leerConfigLocalFallback(empresaNombre, empresaCelular);
        if (empresaFondoCarta) fallback.portada_url = empresaFondoCarta;
        return {
            config: fallback,
            empresaLogo,
            tablaLista: false
        };
    }

    private leerConfigLocalFallback(nombreLocal: string, celular: string): ConfigCartaCliente {
        try {
            const raw = localStorage.getItem(LOCAL_CONFIG_KEY);
            if (raw) {
                return { ...DEFAULT_CONFIG, nombre_local: nombreLocal, whatsapp_numero: celular, ...JSON.parse(raw) };
            }
        } catch {}
        return { ...DEFAULT_CONFIG, nombre_local: nombreLocal, whatsapp_numero: celular };
    }

    private guardarConfigLocal(config: ConfigCartaCliente): void {
        try {
            localStorage.setItem(LOCAL_CONFIG_KEY, JSON.stringify(config));
        } catch {}
    }

    async guardarConfigCarta(config: ConfigCartaCliente): Promise<{ success: boolean; localOnly?: boolean; error?: string }> {
        const basePayload = {
            id: 1,
            nombre_local: (config.nombre_local || DEFAULT_CONFIG.nombre_local).trim(),
            subtitulo: (config.subtitulo || '').trim(),
            wifi_ssid: (config.wifi_ssid || '').trim(),
            wifi_password: (config.wifi_password || '').trim(),
            wifi_tipo: config.wifi_tipo || 'WPA',
            google_review_url: (config.google_review_url || '').trim(),
            whatsapp_numero: (config.whatsapp_numero || '').trim(),
            mensaje_bienvenida: (config.mensaje_bienvenida || '').trim(),
            pedidos_qr_activos: config.pedidos_qr_activos !== false
        };

        const fullPayload = {
            ...basePayload,
            portada_url: (config.portada_url || '').trim() || ''
        };

        this.guardarConfigLocal(fullPayload);

        try {
            let { error } = await this.supabaseService.client
                .from('config_carta_cliente')
                .upsert(fullPayload, { onConflict: 'id' });

            // Si la columna portada_url aún no se agregó con ALTER TABLE, guardar el resto sin fallar
            if (error && String(error.code) === '42703') {
                const retry = await this.supabaseService.client
                    .from('config_carta_cliente')
                    .upsert(basePayload, { onConflict: 'id' });
                if (!retry.error) {
                    return {
                        success: true,
                        error: 'Configuración guardada. Ejecuta ALTER TABLE config_carta_cliente ADD COLUMN portada_url text para sincronizar la portada en la nube.'
                    };
                }
                error = retry.error;
            }

            if (error) {
                if (this.isMissingRelationError(error)) {
                    return {
                        success: false,
                        localOnly: true,
                        error: 'Aún no se ejecutó la migración SQL de Carta QR en Supabase (guardado solo en este navegador).'
                    };
                }
                return { success: false, error: error.message };
            }
            return { success: true };
        } catch (err: any) {
            return { success: false, error: err?.message || 'No se pudo guardar la configuración.' };
        }
    }

    // ─── Catálogo Público para Clientes ─────────────────────────────────────────

    async obtenerCatalogoCartaPublica(): Promise<{
        platos: PlatoCarta[];
        categorias: Array<{ idcategoria: number; nombre: string }>;
        secciones: SeccionCarta[];
        toppings: Array<{ idtoppings: number; nombre: string }>;
    }> {
        const [prodRes, catRes, freqRes, topRes] = await Promise.all([
            this.supabaseService.client
                .from('producto')
                .select('*, categoria:idcategoria(nombre)')
                .is('deleted', null)
                .order('numero_carta', { ascending: true, nullsFirst: false }),
            this.supabaseService.client.from('categoria').select('idcategoria, nombre').is('deleted', null).order('idcategoria', { ascending: true }),
            this.supabaseService.getFrecuenciaProductos(900).catch(() => ({} as Record<number, number>)),
            this.supabaseService.client.from('toppings').select('idtoppings, nombre').is('deleted', null).order('nombre', { ascending: true })
        ]);

        const freqMap: Record<number, number> = freqRes || {};
        const allRows = prodRes.data || [];

        // Filas padre sin precio (idtipoproducto) ej: 11 Ceviche, 30 Chaufas, 44 Sudados, 50 Parihuelas...
        const padresMap = new Map<number, string>();
        for (const r of allRows) {
            if (!r.preciounitario || Number(r.preciounitario) <= 0) {
                padresMap.set(Number(r.idproducto), String(r.nombre || '').trim());
            }
        }

        const platos: PlatoCarta[] = allRows
            .filter((p: any) => {
                const nomLower = String(p.nombre || '').trim().toLowerCase();
                if (p.mostrar_en_carta === false) return false;
                if (p.mostrar_en_carta === undefined && this.INTERNAL_HIDDEN_NAMES.has(nomLower)) return false;
                return Number(p.preciounitario) > 0;
            })
            .map((p: any) => {
                const idCat = Number(p.idcategoria) || 0;
                const catNom = p.categoria?.nombre || 'Carta';
                const idTipo = p.idtipoproducto != null ? Number(p.idtipoproducto) : null;
                const grupo = this.resolverSeccionCarta(String(p.nombre || ''), idCat, catNom, idTipo, padresMap);

                return {
                    idproducto: Number(p.idproducto),
                    nombre: String(p.nombre || '').trim(),
                    preciounitario: Number(p.preciounitario) || 0,
                    idcategoria: idCat,
                    categoriaNombre: catNom,
                    idtipoproducto: idTipo,
                    grupoCartaKey: grupo.key,
                    grupoCarta: grupo.nombre,
                    numero_carta: p.numero_carta != null ? Number(p.numero_carta) : null,
                    imagen: this.normalizarUrlImagen(p.imagen),
                    descripcion_carta: p.descripcion_carta || null,
                    modelo_3d_url: typeof p.modelo_3d_url === 'string' && p.modelo_3d_url.trim() ? p.modelo_3d_url.trim() : null,
                    mostrar_en_carta: p.mostrar_en_carta !== false,
                    disponible_hoy: p.disponible_hoy !== false,
                    popularidad: freqMap[Number(p.idproducto)] || 0
                };
            });

        const catIdsConPlatos = new Set(platos.map((p) => p.idcategoria));
        const categorias = (catRes.data || [])
            .map((c: any) => ({ idcategoria: Number(c.idcategoria), nombre: String(c.nombre || '').trim() }))
            .filter((c: any) => catIdsConPlatos.has(c.idcategoria));

        const secciones = this.construirSeccionesOrdenadas(platos);

        const toppings = (topRes.data || []).map((t: any) => ({
            idtoppings: Number(t.idtoppings),
            nombre: String(t.nombre || '').trim()
        }));

        return { platos, categorias, secciones, toppings };
    }

    private resolverSeccionCarta(
        nombre: string,
        idcategoria: number,
        categoriaNombre: string,
        idtipoproducto: number | null,
        padresMap: Map<number, string>
    ): { key: string; nombre: string } {
        const nom = nombre
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '');

        if (idcategoria === 8) return { key: 'promociones', nombre: 'Promociones' };
        if (idcategoria === 1) return { key: 'duos', nombre: 'Dúos' };
        if (idcategoria === 3) return { key: 'trios', nombre: 'Tríos' };
        if (idcategoria === 5) return { key: 'bebidas', nombre: 'Bebidas' };
        if (idcategoria === 7) return { key: 'porciones', nombre: 'Porciones' };
        if (idcategoria === 4 || idtipoproducto === 59) return { key: 'piqueos', nombre: 'Piqueos' };

        if (idtipoproducto === 11 || idtipoproducto === 17 || (idcategoria === 2 && /(ceviche|tiradito)/.test(nom) && !nom.includes('menu'))) {
            return { key: 'ceviches', nombre: 'Ceviches y Tiraditos' };
        }
        if (idtipoproducto === 30 || idtipoproducto === 35 || (idcategoria === 2 && /(chaufa|arroz)/.test(nom) && !nom.includes('menu'))) {
            return { key: 'chaufas_arroces', nombre: 'Chaufas y Arroces' };
        }
        if (idtipoproducto === 27 || (idcategoria === 2 && nom.includes('jalea'))) {
            return { key: 'jaleas', nombre: 'Jaleas' };
        }
        if (idtipoproducto === 21 || (idcategoria === 2 && nom.includes('chicharron') && !nom.includes('menu'))) {
            return { key: 'chicharrones', nombre: 'Chicharrones' };
        }
        if (idtipoproducto === 44 || /(sudado|dieta de pescado)/.test(nom)) {
            return { key: 'sudados', nombre: 'Sudados' };
        }
        if (idtipoproducto === 50 || nom.includes('parihuela')) {
            return { key: 'parihuelas', nombre: 'Parihuelas' };
        }
        if (idtipoproducto === 56 || nom.includes('chupe')) {
            return { key: 'chupes', nombre: 'Chupes' };
        }
        if (idtipoproducto === 39 || (idcategoria === 2 && /(filete|cabrilla|trucha|picante|menu)/.test(nom))) {
            return { key: 'filetes_menus', nombre: 'Filetes y Menús' };
        }

        if (idtipoproducto && padresMap.has(idtipoproducto)) {
            return { key: `tipo-${idtipoproducto}`, nombre: padresMap.get(idtipoproducto)! };
        }

        return { key: `cat-${idcategoria}`, nombre: categoriaNombre || 'Carta' };
    }

    private construirSeccionesOrdenadas(platos: PlatoCarta[]): SeccionCarta[] {
        const order = [
            'promociones',
            'ceviches',
            'piqueos',
            'chaufas_arroces',
            'jaleas',
            'chicharrones',
            'sudados',
            'parihuelas',
            'chupes',
            'filetes_menus',
            'duos',
            'trios',
            'bebidas',
            'porciones'
        ];
        const map = new Map<string, SeccionCarta>();
        for (const p of platos) {
            const key = p.grupoCartaKey || `cat-${p.idcategoria}`;
            const nombre = p.grupoCarta || p.categoriaNombre;
            const prev = map.get(key);
            if (prev) {
                prev.count += 1;
            } else {
                map.set(key, { key, nombre, count: 1 });
            }
        }
        return Array.from(map.values()).sort((a, b) => {
            const ia = order.indexOf(a.key);
            const ib = order.indexOf(b.key);
            if (ia !== -1 && ib !== -1) return ia - ib;
            if (ia !== -1) return -1;
            if (ib !== -1) return 1;
            return a.nombre.localeCompare(b.nombre);
        });
    }

    // ─── Subida y Compresión de Imágenes / Modelos 3D ───────────────────────────

    async comprimirImagenAWebp(file: File, maxDimension: number = 880, quality: number = 0.82): Promise<{ blob: Blob; dataUrl: string; extension: string }> {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(new Error('No se pudo leer el archivo de imagen.'));
            reader.onload = () => {
                const img = new Image();
                img.onerror = () => reject(new Error('El archivo seleccionado no es una imagen válida.'));
                img.onload = () => {
                    let width = img.naturalWidth || img.width;
                    let height = img.naturalHeight || img.height;

                    if (width > maxDimension || height > maxDimension) {
                        if (width >= height) {
                            height = Math.round((height * maxDimension) / width);
                            width = maxDimension;
                        } else {
                            width = Math.round((width * maxDimension) / height);
                            height = maxDimension;
                        }
                    }

                    const canvas = document.createElement('canvas');
                    canvas.width = width;
                    canvas.height = height;
                    const ctx = canvas.getContext('2d');
                    if (!ctx) {
                        reject(new Error('No se pudo procesar la imagen en canvas.'));
                        return;
                    }
                    ctx.drawImage(img, 0, 0, width, height);

                    const tryFormat = (mime: string, ext: string) => {
                        canvas.toBlob(
                            (blob) => {
                                if (!blob) {
                                    if (mime === 'image/webp') {
                                        tryFormat('image/jpeg', 'jpg');
                                        return;
                                    }
                                    reject(new Error('No se pudo comprimir la imagen.'));
                                    return;
                                }
                                const outReader = new FileReader();
                                outReader.onloadend = () => {
                                    resolve({
                                        blob,
                                        dataUrl: String(outReader.result || ''),
                                        extension: ext
                                    });
                                };
                                outReader.readAsDataURL(blob);
                            },
                            mime,
                            quality
                        );
                    };

                    tryFormat('image/webp', 'webp');
                };
                img.src = String(reader.result || '');
            };
            reader.readAsDataURL(file);
        });
    }

    async subirImagenPlato(file: File, idproducto?: number): Promise<{ url: string; viaStorage: boolean }> {
        const compressed = await this.comprimirImagenAWebp(file, 880, 0.82);
        const path = `platos/plato_${idproducto || 'nuevo'}_${Date.now()}.${compressed.extension}`;

        try {
            const { error: uploadErr } = await this.supabaseService.client.storage
                .from(STORAGE_BUCKET)
                .upload(path, compressed.blob, {
                    contentType: compressed.blob.type || 'image/webp',
                    upsert: true
                });

            if (!uploadErr) {
                const { data } = this.supabaseService.client.storage.from(STORAGE_BUCKET).getPublicUrl(path);
                if (data?.publicUrl) {
                    return { url: data.publicUrl, viaStorage: true };
                }
            }
        } catch {
            // Fallback transparente a Data URL comprimido
        }

        return { url: compressed.dataUrl, viaStorage: false };
    }

    async subirImagenPortada(file: File): Promise<{ url: string; viaStorage: boolean }> {
        const compressed = await this.comprimirImagenAWebp(file, 1400, 0.84);
        const path = `portada/negocio_${Date.now()}.${compressed.extension}`;

        try {
            const { error: uploadErr } = await this.supabaseService.client.storage
                .from(STORAGE_BUCKET)
                .upload(path, compressed.blob, {
                    contentType: compressed.blob.type || 'image/webp',
                    upsert: true
                });

            if (!uploadErr) {
                const { data } = this.supabaseService.client.storage.from(STORAGE_BUCKET).getPublicUrl(path);
                if (data?.publicUrl) {
                    return { url: data.publicUrl, viaStorage: true };
                }
            }
        } catch {
            // fallback a Data URL
        }

        return { url: compressed.dataUrl, viaStorage: false };
    }

    async subirModelo3dPlato(file: File, idproducto?: number): Promise<{ success: boolean; url?: string; error?: string }> {
        const cleanName = file.name.toLowerCase();
        if (!cleanName.endsWith('.glb') && !cleanName.endsWith('.gltf')) {
            return { success: false, error: 'Solo se admiten modelos 3D en formato .glb o .gltf.' };
        }
        const path = `modelos/plato_${idproducto || 'nuevo'}_${Date.now()}.glb`;
        try {
            const { error } = await this.supabaseService.client.storage
                .from(STORAGE_BUCKET)
                .upload(path, file, {
                    contentType: 'model/gltf-binary',
                    upsert: true
                });
            if (error) {
                return {
                    success: false,
                    error: 'Ejecuta la migración SQL de Carta QR en Supabase para habilitar el bucket "platos-carta" para archivos .glb.'
                };
            }
            const { data } = this.supabaseService.client.storage.from(STORAGE_BUCKET).getPublicUrl(path);
            return { success: true, url: data?.publicUrl };
        } catch (err: any) {
            return { success: false, error: err?.message || 'Error subiendo modelo 3D.' };
        }
    }

    // ─── Validación y Generación de QRs por Mesa ────────────────────────────────

    async obtenerMesasConQr(origin?: string): Promise<MesaQrInfo[]> {
        const { data, error } = await this.supabaseService.client
            .from('mesa')
            .select('idmesa, numero, piso, estado, codigo_qr')
            .is('deleted', null)
            .eq('estado', '1')
            .order('piso', { ascending: true })
            .order('numero', { ascending: true });

        if (error || !data) {
            // Fallback si aún no existe la columna codigo_qr
            const fallback = await this.supabaseService.client
                .from('mesa')
                .select('idmesa, numero, piso, estado')
                .is('deleted', null)
                .eq('estado', '1')
                .order('piso', { ascending: true })
                .order('numero', { ascending: true });

            return (fallback.data || [])
                .filter((m: any) => String(m.numero).trim() !== '0')
                .map((m: any) => {
                    const num = String(m.numero).trim();
                    const code = this.generarCodigoQrFallback(num, m.idmesa);
                    return {
                        idmesa: m.idmesa,
                        numero: num,
                        piso: String(m.piso || '1'),
                        codigo_qr: code,
                        url: this.construirUrlMesaQr(origin || '', num, code)
                    };
                });
        }

        return data
            .filter((m: any) => String(m.numero).trim() !== '0')
            .map((m: any) => {
                const num = String(m.numero).trim();
                const code = (m.codigo_qr && String(m.codigo_qr).trim()) || this.generarCodigoQrFallback(num, m.idmesa);
                return {
                    idmesa: m.idmesa,
                    numero: num,
                    piso: String(m.piso || '1'),
                    codigo_qr: code,
                    url: this.construirUrlMesaQr(origin || '', num, code)
                };
            });
    }

    async validarMesaDesdeQr(
        numeroMesa: string | null,
        codigoQr: string | null
    ): Promise<{ valida: boolean; esDelivery?: boolean; mesa?: MesaQrInfo; motivo?: string }> {
        if (!numeroMesa || !String(numeroMesa).trim()) {
            return { valida: false, esDelivery: true };
        }

        const mesas = await this.obtenerMesasConQr();
        const encontrada = mesas.find((m) => m.numero === String(numeroMesa).trim());
        if (!encontrada) {
            return { valida: false, motivo: `No encontramos la Mesa ${numeroMesa} activa en el salón.` };
        }

        if (codigoQr && codigoQr.trim()) {
            if (encontrada.codigo_qr.toUpperCase() !== codigoQr.trim().toUpperCase()) {
                return {
                    valida: false,
                    motivo: 'El código de verificación de la mesa no coincide. Escanea nuevamente el QR físico de tu mesa.'
                };
            }
            return { valida: true, mesa: encontrada };
        }

        // Si abren /carta?mesa=3 sin token ?k=, se permite solo vista de carta (sin enviar) salvo que no haya token en BD
        return {
            valida: false,
            mesa: encontrada,
            motivo: 'Modo solo lectura: escanea el QR completo de tu mesa para enviar pedidos al mesero.'
        };
    }

    // ─── Solicitudes de Pedido desde la Mesa (Cliente -> Mesero) ────────────────

    async crearSolicitudMesa(
        solicitud: Omit<SolicitudPedidoMesa, 'id' | 'estado' | 'created_at' | 'updated_at'>
    ): Promise<{ success: boolean; data?: SolicitudPedidoMesa; error?: string }> {
        const payload = {
            idmesa: solicitud.idmesa ?? null,
            numero_mesa: String(solicitud.numero_mesa).trim(),
            piso: String(solicitud.piso || '1'),
            codigo_qr_usado: solicitud.codigo_qr_usado || null,
            nombre_cliente: (solicitud.nombre_cliente || '').trim() || null,
            comentario: (solicitud.comentario || '').trim() || null,
            items: solicitud.items,
            total: Number(solicitud.total) || 0,
            estado: 'pendiente'
        };

        const { data, error } = await this.supabaseService.client
            .from('solicitud_pedido_mesa')
            .insert(payload)
            .select()
            .single();

        if (error) {
            if (this.isMissingRelationError(error)) {
                return {
                    success: false,
                    error: 'El restaurante aún está terminando de activar los pedidos desde mesa (falta ejecutar la migración SQL).'
                };
            }
            return { success: false, error: error.message || 'No se pudo enviar tu solicitud.' };
        }

        // Aviso inmediato vía Supabase Broadcast a todos los meseros conectados
        this.emitirBroadcastSolicitud('nueva-solicitud', data);

        return { success: true, data };
    }

    async obtenerSolicitudPorId(id: number): Promise<SolicitudPedidoMesa | null> {
        const { data, error } = await this.supabaseService.client
            .from('solicitud_pedido_mesa')
            .select('*')
            .eq('id', id)
            .maybeSingle();

        if (error || !data) return null;
        return data as SolicitudPedidoMesa;
    }

    async listarSolicitudesPendientes(): Promise<SolicitudPedidoMesa[]> {
        const { data, error } = await this.supabaseService.client
            .from('solicitud_pedido_mesa')
            .select('*')
            .eq('estado', 'pendiente')
            .order('created_at', { ascending: true })
            .limit(30);

        if (error) {
            if (!this.isMissingRelationError(error)) {
                console.warn('[CartaCliente] Error listando solicitudes pendientes:', error.message);
            }
            return [];
        }
        return (data || []) as SolicitudPedidoMesa[];
    }

    suscribirSolicitudesMesero(onCambio: (payload?: any) => void) {
        return this.supabaseService.client
            .channel('carta-mesa-solicitudes-meseros')
            .on('postgres_changes', { event: '*', schema: 'public', table: 'solicitud_pedido_mesa' }, (p) => onCambio(p))
            .on('broadcast', { event: 'nueva-solicitud' }, (p) => onCambio(p))
            .on('broadcast', { event: 'solicitud-actualizada' }, (p) => onCambio(p))
            .subscribe();
    }

    suscribirEstadoSolicitudCliente(solicitudId: number, onUpdate: (sol: SolicitudPedidoMesa) => void) {
        return this.supabaseService.client
            .channel(`carta-cliente-sol-${solicitudId}`)
            .on(
                'postgres_changes',
                { event: 'UPDATE', schema: 'public', table: 'solicitud_pedido_mesa', filter: `id=eq.${solicitudId}` },
                (p: any) => {
                    if (p?.new) onUpdate(p.new as SolicitudPedidoMesa);
                }
            )
            .on('broadcast', { event: 'solicitud-actualizada' }, (msg: any) => {
                if (Number(msg?.payload?.id) === Number(solicitudId)) {
                    onUpdate(msg.payload as SolicitudPedidoMesa);
                }
            })
            .subscribe();
    }

    private emitirBroadcastSolicitud(event: string, payload: any): void {
        try {
            const ch = this.supabaseService.client.channel('carta-mesa-solicitudes-meseros');
            ch.subscribe((status: string) => {
                if (status === 'SUBSCRIBED') {
                    ch.send({ type: 'broadcast', event, payload });
                    setTimeout(() => {
                        try {
                            this.supabaseService.client.removeChannel(ch);
                        } catch {}
                    }, 800);
                }
            });
        } catch {
            // ignore broadcast issues
        }
    }

    private emitirBroadcastSyncMesas(mesa: string): void {
        try {
            const ch = this.supabaseService.client.channel('realtime-pedidos-home-global');
            ch.subscribe((status: string) => {
                if (status === 'SUBSCRIBED') {
                    ch.send({ type: 'broadcast', event: 'pedido-sync', payload: { mesa, ts: Date.now() } });
                    setTimeout(() => {
                        try {
                            this.supabaseService.client.removeChannel(ch);
                        } catch {}
                    }, 800);
                }
            });
        } catch {}
    }

    /**
     * El mesero acepta la solicitud de mesa:
     * - Si la mesa ya tiene pedido activo, anexa los nuevos platos al pedido existente.
     * - Si la mesa está libre, registra un nuevo pedido oficial.
     * - Marca la solicitud como 'aceptado' y notifica al cliente y a todos los dispositivos del salón.
     */
    async aceptarSolicitudYRegistrarPedido(
        solicitud: SolicitudPedidoMesa,
        idmozo: number,
        nombreMesero: string
    ): Promise<{ success: boolean; idpedido?: number; anexado?: boolean; error?: string }> {
        if (!solicitud.id) return { success: false, error: 'Solicitud inválida.' };

        try {
            // 1. Verificar que siga pendiente (evitar doble aceptación por dos meseros)
            const actual = await this.obtenerSolicitudPorId(solicitud.id);
            if (!actual || actual.estado !== 'pendiente') {
                return { success: false, error: 'Esta solicitud ya fue atendida por otro mesero.' };
            }

            const fechaPeru = await this.supabaseService.getFechaPeruHoy();
            const rawMesa = String(solicitud.numero_mesa || '').trim();
            const esDelivery =
                rawMesa === '0' ||
                rawMesa.toUpperCase() === 'DELIVERY' ||
                String(solicitud.piso || '').toLowerCase() === 'delivery';
            const numMesa = esDelivery ? '0' : rawMesa;

            const nuevosDetalles = (solicitud.items || []).map((it: ItemSolicitudMesa) => {
                const topStr =
                    Array.isArray(it.toppings) && it.toppings.length > 0
                        ? it.toppings.map((t) => t.idtoppings).join(',')
                        : '';
                return {
                    idpedidodetalle: 0,
                    idpedido: 0,
                    idproducto: Number(it.idproducto),
                    nombre: it.nombre,
                    cantidad: Number(it.cantidad) || 1,
                    preciounitario: Number(it.preciounitario) || 0,
                    total: (Number(it.cantidad) || 1) * (Number(it.preciounitario) || 0),
                    lugarpedido: esDelivery || it.para_llevar ? '1' : '0',
                    comentario: it.nota || '',
                    descripcion: it.nota || '',
                    idtoppings: it.toppings || [],
                    toppings: topStr,
                    id_created_at: 1
                };
            });

            const notaExtraCliente = [
                esDelivery ? 'Delivery Carta Web' : '',
                solicitud.nombre_cliente ? (esDelivery ? `Cliente: ${solicitud.nombre_cliente}` : `Cliente QR: ${solicitud.nombre_cliente}`) : '',
                solicitud.comentario || '',
                ...(solicitud.items || [])
                    .filter((i) => i.nota && i.nota.trim())
                    .map((i) => `${i.nombre}: ${i.nota?.trim()}`)
            ]
                .filter(Boolean)
                .join(' | ');

            // 2. En mesa física: si ya tiene pedido abierto hoy, anexar. En Delivery: siempre crear pedido independiente.
            let pedidoExistente: any = null;
            if (!esDelivery) {
                const pedidosRes = await this.supabaseService.getPedidosHoy();
                const pedidosActivos = pedidosRes?.data || [];
                pedidoExistente = pedidosActivos.find(
                    (p: any) => String(p.mesa).trim() === numMesa && (p.estado == 1 || p.estado === true)
                );
            }

            let idpedidoGenerado = 0;
            let anexado = false;

            if (pedidoExistente) {
                anexado = true;
                const detallesExistentes = (pedidoExistente.pedidodetalle || []).map((det: any) => ({
                    idpedidodetalle: det.idpedidodetalle || 0,
                    idpedido: pedidoExistente.idpedido,
                    idproducto: det.idproducto,
                    nombre: det.producto?.nombre || det.nombre || 'PLATO',
                    cantidad: Number(det.cantidad) || 1,
                    preciounitario: det.precioU != null ? Number(det.precioU) : Number(det.preciounitario) || 0,
                    total: det.total != null ? Number(det.total) : (Number(det.cantidad) || 1) * (Number(det.precioU) || 0),
                    lugarpedido: det.lugarpedido || '0',
                    comentario: det.comentario || '',
                    descripcion: det.descripcion || '',
                    idtoppings: [],
                    toppings: det.toppings || '',
                    id_created_at: 1
                }));

                const comentarioCombinado = [pedidoExistente.comentario || '', notaExtraCliente]
                    .filter(Boolean)
                    .join(' | ');

                const todosDetalles = [
                    ...detallesExistentes,
                    ...nuevosDetalles.map((d) => ({ ...d, idpedido: pedidoExistente.idpedido }))
                ];

                const pedidoUpdate = {
                    idpedido: pedidoExistente.idpedido,
                    mesa: numMesa,
                    delivery: 0,
                    idmozo: pedidoExistente.idmozo || idmozo,
                    cliente: pedidoExistente.cliente || solicitud.nombre_cliente || '',
                    comentario: comentarioCombinado,
                    descuento: Number(pedidoExistente.descuento) || 0,
                    fecha: pedidoExistente.fecha ? String(pedidoExistente.fecha).slice(0, 10) : fechaPeru,
                    visa: Number(pedidoExistente.visa) || 0,
                    yape: Number(pedidoExistente.yape) || 0,
                    plin: Number(pedidoExistente.plin) || 0,
                    efectivo: Number(pedidoExistente.efectivo) || 0
                };

                const { data, error } = await this.pedidoService.editarPedidoCompleto(pedidoUpdate, todosDetalles);
                if (error || !data?.success) {
                    return { success: false, error: data?.error || error?.message || 'Error al anexar pedido en la mesa.' };
                }
                idpedidoGenerado = Number(pedidoExistente.idpedido);
            } else {
                const nuevoPedido = {
                    idpedido: 0,
                    mesa: numMesa,
                    delivery: esDelivery ? 1 : 0,
                    idmozo: idmozo || 1,
                    cliente: solicitud.nombre_cliente || (esDelivery ? 'Cliente Delivery' : ''),
                    comentario: notaExtraCliente,
                    descuento: 0,
                    fecha: fechaPeru,
                    es_chatbot: false,
                    visa: 0,
                    yape: 0,
                    plin: 0,
                    efectivo: 0
                };

                const { data, error } = await this.pedidoService.insertarPedidoCompleto(nuevoPedido, nuevosDetalles);
                if (error || !data?.success) {
                    return { success: false, error: data?.error || error?.message || 'Error al registrar el pedido en la mesa.' };
                }
                idpedidoGenerado = Number(data?.idpedido || data?.data?.idpedido || 0);
            }

            // 3. Marcar solicitud como aceptada
            const { data: updatedSol } = await this.supabaseService.client
                .from('solicitud_pedido_mesa')
                .update({
                    estado: 'aceptado',
                    atendido_por: nombreMesero,
                    idpedido_generado: idpedidoGenerado || null
                })
                .eq('id', solicitud.id)
                .select()
                .single();

            const solFinal: SolicitudPedidoMesa = (updatedSol as SolicitudPedidoMesa) || {
                ...solicitud,
                estado: 'aceptado',
                atendido_por: nombreMesero,
                idpedido_generado: idpedidoGenerado || null
            };

            this.emitirBroadcastSolicitud('solicitud-actualizada', solFinal);
            this.emitirBroadcastSyncMesas(numMesa);
            this.solicitudAceptada$.next({ solicitud: solFinal, idpedido: idpedidoGenerado });

            return { success: true, idpedido: idpedidoGenerado, anexado };
        } catch (err: any) {
            return { success: false, error: err?.message || 'Ocurrió un error al aceptar la solicitud.' };
        }
    }

    async rechazarSolicitudMesa(
        solicitudId: number,
        motivo: string,
        atendidoPor: string
    ): Promise<{ success: boolean; error?: string }> {
        const { data, error } = await this.supabaseService.client
            .from('solicitud_pedido_mesa')
            .update({
                estado: 'rechazado',
                motivo_rechazo: (motivo || 'Pedido no disponible en este momento').trim(),
                atendido_por: atendidoPor
            })
            .eq('id', solicitudId)
            .select()
            .single();

        if (error) {
            return { success: false, error: error.message };
        }

        if (data) {
            this.emitirBroadcastSolicitud('solicitud-actualizada', data);
        }
        return { success: true };
    }

    // ─── Buzón de Sugerencias ───────────────────────────────────────────────────

    async enviarSugerencia(sug: SugerenciaBuzon): Promise<{ success: boolean; error?: string }> {
        const payload = {
            numero_mesa: sug.numero_mesa || null,
            tipo: sug.tipo || 'sugerencia',
            calificacion: Math.min(5, Math.max(1, Number(sug.calificacion) || 5)),
            mensaje: (sug.mensaje || '').trim(),
            nombre_contacto: (sug.nombre_contacto || '').trim() || null,
            telefono_contacto: (sug.telefono_contacto || '').trim() || null,
            leido: false
        };

        if (!payload.mensaje) {
            return { success: false, error: 'Escribe tu comentario o sugerencia antes de enviar.' };
        }

        const { error } = await this.supabaseService.client.from('buzon_sugerencias').insert(payload);
        if (error) {
            if (this.isMissingRelationError(error)) {
                return {
                    success: false,
                    error: 'El buzón aún no está activado en la base de datos (falta ejecutar la migración SQL).'
                };
            }
            return { success: false, error: error.message };
        }
        return { success: true };
    }

    async listarSugerencias(): Promise<{ data: SugerenciaBuzon[]; tablaLista: boolean }> {
        const { data, error } = await this.supabaseService.client
            .from('buzon_sugerencias')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(100);

        if (error) {
            return { data: [], tablaLista: !this.isMissingRelationError(error) };
        }
        return { data: (data || []) as SugerenciaBuzon[], tablaLista: true };
    }

    async marcarSugerenciaLeida(id: number, leido: boolean): Promise<boolean> {
        const { error } = await this.supabaseService.client.from('buzon_sugerencias').update({ leido }).eq('id', id);
        return !error;
    }

    async eliminarSugerencia(id: number): Promise<boolean> {
        const { error } = await this.supabaseService.client.from('buzon_sugerencias').delete().eq('id', id);
        return !error;
    }
}
