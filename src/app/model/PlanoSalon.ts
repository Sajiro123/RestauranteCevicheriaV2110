export type TipoFormaMesa = 'cuadrada' | 'redonda' | 'rectangular' | 'compacta';

export type TipoElementoPlano =
    | 'bar'
    | 'cocina'
    | 'bano'
    | 'division'
    | 'caja'
    | 'escalera'
    | 'entrada'
    | 'zona';

export type EstiloDivision = 'muro' | 'madera' | 'vidrio' | 'barra';

export type ColorZona = 'ambar' | 'esmeralda' | 'azul' | 'terracota' | 'piedra';

export interface MesaLayoutPos {
    numero: string;
    x: number; // % of canvas width (0..100)
    y: number; // % of canvas height (0..100)
    w: number; // % of canvas width
    h: number; // % of canvas height
    forma: TipoFormaMesa;
    sillas: number; // 2 | 4 | 6 | 8
    rotacion?: number; // 0 | 90
    etiqueta?: string;
}

export interface ElementoPlano {
    id: string;
    tipo: TipoElementoPlano;
    label: string;
    x: number; // % of canvas width (0..100)
    y: number; // % of canvas height (0..100)
    w: number; // % of canvas width
    h: number; // % of canvas height
    rotacion?: number; // 0 | 90 | 180 | 270
    estiloDivision?: EstiloDivision;
    color?: ColorZona;
}

export interface PlanoPisoConfig {
    piso: '1' | '2';
    mesas: Record<string, MesaLayoutPos>;
    elementos: ElementoPlano[];
    updatedAt?: string;
}

export interface PlanoSalonStore {
    version: number;
    pisos: Record<'1' | '2', PlanoPisoConfig>;
}

export interface PaletteItemDef {
    tipo: TipoElementoPlano | 'mesa';
    titulo: string;
    subtitulo: string;
    icono: string;
    defaultW: number;
    defaultH: number;
    defaultLabel: string;
    estiloDivision?: EstiloDivision;
    color?: ColorZona;
}

export const PALETTE_ELEMENTOS: PaletteItemDef[] = [
    {
        tipo: 'mesa',
        titulo: 'Nueva Mesa',
        subtitulo: 'Crea y ubica una mesa',
        icono: 'pi pi-th-large',
        defaultW: 15,
        defaultH: 23,
        defaultLabel: 'MESA'
    },
    {
        tipo: 'cocina',
        titulo: 'Cocina',
        subtitulo: 'Área de cocina / barra',
        icono: 'fa-solid fa-fire-burner',
        defaultW: 24,
        defaultH: 18,
        defaultLabel: 'COCINA'
    },
    {
        tipo: 'bano',
        titulo: 'Baño / SS.HH.',
        subtitulo: 'Servicios higiénicos',
        icono: 'fa-solid fa-restroom',
        defaultW: 15,
        defaultH: 16,
        defaultLabel: 'BAÑO'
    },
    {
        tipo: 'bar',
        titulo: 'Bar',
        subtitulo: 'Barra con taburetes',
        icono: 'fa-solid fa-martini-glass-citrus',
        defaultW: 18,
        defaultH: 22,
        defaultLabel: 'BAR'
    },
    {
        tipo: 'division',
        titulo: 'División',
        subtitulo: 'Pared o separador',
        icono: 'fa-solid fa-grip-lines',
        defaultW: 28,
        defaultH: 2.6,
        defaultLabel: 'DIVISIÓN',
        estiloDivision: 'madera'
    },
    {
        tipo: 'escalera',
        titulo: 'Escalera',
        subtitulo: 'Acceso entre pisos',
        icono: 'fa-solid fa-stairs',
        defaultW: 14,
        defaultH: 18,
        defaultLabel: 'ESCALERA'
    },
    {
        tipo: 'caja',
        titulo: 'Caja',
        subtitulo: 'Módulo de cobro',
        icono: 'fa-solid fa-cash-register',
        defaultW: 15,
        defaultH: 13,
        defaultLabel: 'CAJA'
    },
    {
        tipo: 'entrada',
        titulo: 'Entrada',
        subtitulo: 'Puerta de ingreso',
        icono: 'fa-solid fa-door-open',
        defaultW: 14,
        defaultH: 7,
        defaultLabel: 'ENTRADA'
    },
    {
        tipo: 'zona',
        titulo: 'Zona / Área',
        subtitulo: 'Terraza, VIP, Salón',
        icono: 'fa-solid fa-vector-square',
        defaultW: 30,
        defaultH: 28,
        defaultLabel: 'ZONA VIP',
        color: 'ambar'
    }
];
