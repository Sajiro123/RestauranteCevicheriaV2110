import { Injectable } from '@angular/core';
import { SupabaseService } from '../../services/supabase.service';
import { Mesa } from '../../model/Mesa';
import {
    ElementoPlano,
    MesaLayoutPos,
    PlanoPisoConfig,
    PlanoSalonStore
} from '../../model/PlanoSalon';

const STORAGE_KEY = 'willy_plano_salon_v1';

// Mapeo original del Primer Piso (5 cols x 3 rows, Col 3 Row 2 = BAR)
const DEFAULT_FLOOR1_POS: Record<number, { col: number; row: number }> = {
    3: { col: 1, row: 1 },
    4: { col: 2, row: 1 },
    9: { col: 4, row: 1 },
    10: { col: 5, row: 1 },
    2: { col: 1, row: 2 },
    5: { col: 2, row: 2 },
    8: { col: 4, row: 2 },
    11: { col: 5, row: 2 },
    1: { col: 1, row: 3 },
    6: { col: 2, row: 3 },
    7: { col: 4, row: 3 },
    12: { col: 5, row: 3 }
};

// Mapeo original del Segundo Piso (4 cols x 3 rows)
const DEFAULT_FLOOR2_POS: Record<number, { col: number; row: number }> = {
    13: { col: 1, row: 1 },
    16: { col: 2, row: 1 },
    19: { col: 3, row: 1 },
    22: { col: 4, row: 1 },
    14: { col: 1, row: 2 },
    17: { col: 2, row: 2 },
    20: { col: 3, row: 2 },
    23: { col: 4, row: 2 },
    15: { col: 1, row: 3 },
    18: { col: 2, row: 3 },
    21: { col: 3, row: 3 },
    24: { col: 4, row: 3 }
};

@Injectable({
    providedIn: 'root'
})
export class PlanoSalonService {
    public modoLocalFallback = false;

    constructor(private supabaseService: SupabaseService) {}

    private esErrorTablaNoExiste(error: any): boolean {
        if (!error) return false;
        const msg = String(error.message || error.details || '').toLowerCase();
        const code = String(error.code || '');
        const status = Number(error.status || 0);
        return (
            status === 404 ||
            code === '42P01' ||
            code === 'PGRST205' ||
            msg.includes('does not exist') ||
            msg.includes('schema cache') ||
            msg.includes('plano_salon')
        );
    }

    /** Genera la configuración por defecto fiel al diseño arquitectónico actual */
    crearPlanoDefault(piso: '1' | '2', mesasPiso: Mesa[] = []): PlanoPisoConfig {
        const mesasMap: Record<string, MesaLayoutPos> = {};
        const elementos: ElementoPlano[] = [];

        if (piso === '1') {
            elementos.push({
                id: 'bar-default-1',
                tipo: 'bar',
                label: 'BAR',
                x: 41,
                y: 38.5,
                w: 18,
                h: 23,
                rotacion: 0
            });
        }

        const sortedMesas = [...mesasPiso].sort((a, b) => Number(a.numero) - Number(b.numero));

        sortedMesas.forEach((mesa) => {
            const key = String(mesa.numero);
            mesasMap[key] = this.calcularPosicionDefaultMesa(key, piso, Object.values(mesasMap), elementos);
        });

        return {
            piso,
            mesas: mesasMap,
            elementos,
            updatedAt: new Date().toISOString()
        };
    }

    /** Calcula una posición limpia (default histórica o primer espacio libre) para una mesa */
    calcularPosicionDefaultMesa(
        numero: string,
        piso: '1' | '2',
        mesasExistentes: MesaLayoutPos[],
        elementosExistentes: ElementoPlano[]
    ): MesaLayoutPos {
        const n = parseInt(numero, 10);
        const w = 15;
        const h = 23.5;

        if (piso === '1' && DEFAULT_FLOOR1_POS[n]) {
            const { col, row } = DEFAULT_FLOOR1_POS[n];
            // 5 columnas: x = 4, 22, 42.5, 63, 81 | 3 filas: y = 8, 38.5, 69
            const colX: Record<number, number> = { 1: 4, 2: 22, 3: 42.5, 4: 63, 5: 81 };
            const rowY: Record<number, number> = { 1: 8, 2: 38.5, 3: 69 };
            return {
                numero,
                x: colX[col],
                y: rowY[row],
                w,
                h,
                forma: 'cuadrada',
                sillas: 4,
                rotacion: 0
            };
        }

        if (piso === '2' && DEFAULT_FLOOR2_POS[n]) {
            const { col, row } = DEFAULT_FLOOR2_POS[n];
            // 4 columnas equilibradas para Segundo Piso
            const colX: Record<number, number> = { 1: 7, 2: 30, 3: 53, 4: 76 };
            const rowY: Record<number, number> = { 1: 8, 2: 38.5, 3: 69 };
            return {
                numero,
                x: colX[col],
                y: rowY[row],
                w,
                h,
                forma: 'cuadrada',
                sillas: 4,
                rotacion: 0
            };
        }

        // Buscar un espacio libre en la rejilla candidata sin solaparse
        const candidateCols = [5, 23, 42, 61, 79];
        const candidateRows = [8, 38, 68];

        for (const cy of candidateRows) {
            for (const cx of candidateCols) {
                const solapa = this.colisionaConAlgo(cx, cy, w, h, mesasExistentes, elementosExistentes);
                if (!solapa) {
                    return {
                        numero,
                        x: cx,
                        y: cy,
                        w,
                        h,
                        forma: 'cuadrada',
                        sillas: 4,
                        rotacion: 0
                    };
                }
            }
        }

        // Si todo está lleno, escalonar sutilmente en el centro
        const offset = (mesasExistentes.length % 6) * 2.5;
        return {
            numero,
            x: Math.min(82, 36 + offset),
            y: Math.min(72, 34 + offset),
            w,
            h,
            forma: 'cuadrada',
            sillas: 4,
            rotacion: 0
        };
    }

    private colisionaConAlgo(
        x: number,
        y: number,
        w: number,
        h: number,
        mesas: MesaLayoutPos[],
        elementos: ElementoPlano[]
    ): boolean {
        const margin = 1.5;
        for (const m of mesas) {
            if (
                x < m.x + m.w + margin &&
                x + w + margin > m.x &&
                y < m.y + m.h + margin &&
                y + h + margin > m.y
            ) {
                return true;
            }
        }
        for (const el of elementos) {
            if (el.tipo === 'zona') continue; // las zonas están debajo de las mesas
            if (
                x < el.x + el.w + margin &&
                x + w + margin > el.x &&
                y < el.y + el.h + margin &&
                y + h + margin > el.y
            ) {
                return true;
            }
        }
        return false;
    }

    /**
     * Sincroniza las mesas activas de un piso con su plano guardado SIN borrar
     * posiciones/tamaños existentes cuando el listado aún está vacío o parcial.
     */
    sincronizarMesasEnPlano(
        plano: PlanoPisoConfig,
        mesasPiso: Mesa[],
        mesasOtroPiso: Mesa[] = []
    ): PlanoPisoConfig {
        const copia: PlanoPisoConfig = this.clonarPlano(plano);
        if (!copia.mesas || typeof copia.mesas !== 'object') {
            copia.mesas = {};
        }
        if (!Array.isArray(copia.elementos)) {
            copia.elementos = [];
        }

        // Normalizar valores numéricos de posiciones/tamaños guardados
        for (const key of Object.keys(copia.mesas)) {
            const m = copia.mesas[key];
            if (!m) {
                delete copia.mesas[key];
                continue;
            }
            copia.mesas[key] = {
                ...m,
                numero: String(m.numero ?? key),
                x: Number(m.x) || 0,
                y: Number(m.y) || 0,
                w: Math.max(5, Number(m.w) || 15),
                h: Math.max(5, Number(m.h) || 23.5),
                sillas: Number(m.sillas) || 4,
                rotacion: Number(m.rotacion) || 0
            };
        }

        // Si alguna mesa pasó al otro piso en la BD, removerla de este piso
        if (mesasOtroPiso.length > 0) {
            const otroPisoSet = new Set(mesasOtroPiso.map((m) => String(m.numero)));
            for (const key of Object.keys(copia.mesas)) {
                if (otroPisoSet.has(key)) {
                    delete copia.mesas[key];
                }
            }
        }

        // Agregar cualquier mesa activa que aún no tenga posición guardada
        const sorted = [...mesasPiso].sort((a, b) => Number(a.numero) - Number(b.numero));
        for (const mesa of sorted) {
            const key = String(mesa.numero);
            if (!copia.mesas[key]) {
                copia.mesas[key] = this.calcularPosicionDefaultMesa(
                    key,
                    copia.piso,
                    Object.values(copia.mesas),
                    copia.elementos
                );
            }
        }

        return copia;
    }

    clonarPlano(plano: PlanoPisoConfig): PlanoPisoConfig {
        return JSON.parse(JSON.stringify(plano));
    }

    /** Lee caché local instantánea */
    leerLocal(): PlanoSalonStore | null {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw) as PlanoSalonStore;
            if (parsed && parsed.pisos) {
                return parsed;
            }
        } catch (err) {
            console.warn('[PlanoSalonService] Error leyendo caché local:', err);
        }
        return null;
    }

    /** Devuelve planos iniciales desde caché local de forma síncrona sin borrar mesas guardadas */
    obtenerPlanosLocales(mesas: Mesa[] = []): Record<'1' | '2', PlanoPisoConfig> {
        const mesasPiso1 = mesas.filter((m) => String(m.numero) !== '0' && String(m.piso) === '1');
        const mesasPiso2 = mesas.filter((m) => String(m.numero) !== '0' && String(m.piso) === '2');

        const local = this.leerLocal();
        const plano1: PlanoPisoConfig = local?.pisos?.['1']
            ? this.clonarPlano(local.pisos['1'])
            : this.crearPlanoDefault('1', mesasPiso1);
        const plano2: PlanoPisoConfig = local?.pisos?.['2']
            ? this.clonarPlano(local.pisos['2'])
            : this.crearPlanoDefault('2', mesasPiso2);

        return {
            '1': this.sincronizarMesasEnPlano(plano1, mesasPiso1, mesasPiso2),
            '2': this.sincronizarMesasEnPlano(plano2, mesasPiso2, mesasPiso1)
        };
    }

    /** Guarda caché local instantánea */
    guardarLocal(pisos: Record<'1' | '2', PlanoPisoConfig>): void {
        try {
            const store: PlanoSalonStore = {
                version: 1,
                pisos
            };
            localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
        } catch (err) {
            console.warn('[PlanoSalonService] Error guardando caché local:', err);
        }
    }

    /** Carga los planos de ambos pisos (Supabase primero, fallback transparente a localStorage / default) */
    async cargarPlanos(mesas: Mesa[] = []): Promise<Record<'1' | '2', PlanoPisoConfig>> {
        const mesasPiso1 = mesas.filter((m) => String(m.numero) !== '0' && String(m.piso) === '1');
        const mesasPiso2 = mesas.filter((m) => String(m.numero) !== '0' && String(m.piso) === '2');

        const local = this.leerLocal();
        let plano1: PlanoPisoConfig = local?.pisos?.['1']
            ? this.clonarPlano(local.pisos['1'])
            : this.crearPlanoDefault('1', mesasPiso1);
        let plano2: PlanoPisoConfig = local?.pisos?.['2']
            ? this.clonarPlano(local.pisos['2'])
            : this.crearPlanoDefault('2', mesasPiso2);

        try {
            const { data, error } = await this.supabaseService.client
                .from('plano_salon')
                .select('piso, layout, updated_at');

            if (error) {
                if (this.esErrorTablaNoExiste(error)) {
                    this.modoLocalFallback = true;
                } else {
                    console.warn('[PlanoSalonService] Error consultando plano_salon:', error);
                }
            } else {
                this.modoLocalFallback = false;
                if (Array.isArray(data) && data.length > 0) {
                    for (const row of data) {
                        const pKey = String(row.piso) === '2' ? '2' : '1';
                        const layout = row.layout || {};
                        const parsed: PlanoPisoConfig = {
                            piso: pKey,
                            mesas: layout.mesas && typeof layout.mesas === 'object' ? layout.mesas : {},
                            elementos: Array.isArray(layout.elementos) ? layout.elementos : [],
                            updatedAt: row.updated_at || new Date().toISOString()
                        };

                        const localPiso = local?.pisos?.[pKey];
                        const cloudVacio =
                            Object.keys(parsed.mesas).length === 0 && parsed.elementos.length === 0;
                        const localTieneDatos =
                            !!localPiso &&
                            (Object.keys(localPiso.mesas || {}).length > 0 ||
                                (localPiso.elementos || []).length > 0);
                        const localEsMasReciente =
                            !!localPiso?.updatedAt &&
                            !!row.updated_at &&
                            new Date(localPiso.updatedAt).getTime() >
                                new Date(row.updated_at).getTime() + 2000;

                        if ((cloudVacio && localTieneDatos) || (localEsMasReciente && localTieneDatos)) {
                            continue;
                        }

                        if (pKey === '1') plano1 = parsed;
                        else plano2 = parsed;
                    }
                }
            }
        } catch (err) {
            this.modoLocalFallback = true;
            console.warn('[PlanoSalonService] Fallback local activo para plano_salon:', err);
        }

        const resultado: Record<'1' | '2', PlanoPisoConfig> = {
            '1': this.sincronizarMesasEnPlano(plano1, mesasPiso1, mesasPiso2),
            '2': this.sincronizarMesasEnPlano(plano2, mesasPiso2, mesasPiso1)
        };

        // Solo actualizar caché local cuando ya tenemos mesas cargadas o no había caché previa
        if (mesas.length > 0 || !local) {
            this.guardarLocal(resultado);
        }
        return resultado;
    }

    /** Guarda un piso específico o ambos en localStorage y Supabase */
    async guardarPlanos(
        pisos: Record<'1' | '2', PlanoPisoConfig>
    ): Promise<{ savedToCloud: boolean; savedLocally: boolean; error?: any }> {
        const now = new Date().toISOString();
        pisos['1'].updatedAt = now;
        pisos['2'].updatedAt = now;

        this.guardarLocal(pisos);

        try {
            const payload = [
                {
                    piso: 1,
                    layout: {
                        mesas: pisos['1'].mesas,
                        elementos: pisos['1'].elementos
                    },
                    updated_at: now
                },
                {
                    piso: 2,
                    layout: {
                        mesas: pisos['2'].mesas,
                        elementos: pisos['2'].elementos
                    },
                    updated_at: now
                }
            ];

            const { error } = await this.supabaseService.client
                .from('plano_salon')
                .upsert(payload, { onConflict: 'piso' });

            if (error) {
                if (this.esErrorTablaNoExiste(error)) {
                    this.modoLocalFallback = true;
                    return { savedToCloud: false, savedLocally: true };
                }
                return { savedToCloud: false, savedLocally: true, error };
            }

            this.modoLocalFallback = false;
            return { savedToCloud: true, savedLocally: true };
        } catch (error) {
            this.modoLocalFallback = true;
            return { savedToCloud: false, savedLocally: true, error };
        }
    }

    /** Suscripción en tiempo real a cambios del plano en Supabase */
    suscribirRealtime(onChange: () => void): any {
        try {
            return this.supabaseService.client
                .channel('realtime-plano-salon')
                .on(
                    'postgres_changes',
                    { event: '*', schema: 'public', table: 'plano_salon' },
                    () => onChange()
                )
                .subscribe();
        } catch {
            return null;
        }
    }

    // ─── Operaciones CRUD sobre tabla `mesa` ──────────────────────────────────

    async obtenerSiguienteNumeroMesa(): Promise<number> {
        const res = await this.supabaseService.getAllMesasRaw();
        const rows = (res.data || []).filter((m: any) => String(m.estado) === '1');
        const usados = new Set(rows.map((m: any) => Number(m.numero)).filter((n: number) => !isNaN(n)));
        let candidato = 1;
        while (usados.has(candidato)) {
            candidato++;
        }
        return candidato;
    }

    async crearMesa(numero: number, piso: '1' | '2') {
        return this.supabaseService.createOrReactivateMesa(numero, Number(piso));
    }

    async actualizarMesa(idmesa: number, cambios: { numero?: number; piso?: number }) {
        return this.supabaseService.updateMesa(idmesa, cambios);
    }

    async desactivarMesa(idmesa: number) {
        return this.supabaseService.deactivateMesa(idmesa);
    }
}
