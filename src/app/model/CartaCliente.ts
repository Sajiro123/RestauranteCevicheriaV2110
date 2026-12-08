export interface ConfigCartaCliente {
    id?: number;
    nombre_local: string;
    subtitulo: string;
    wifi_ssid: string;
    wifi_password: string;
    wifi_tipo: 'WPA' | 'WEP' | 'nopass';
    google_review_url: string;
    whatsapp_numero: string;
    mensaje_bienvenida: string;
    portada_url?: string | null;
    pedidos_qr_activos: boolean;
    updated_at?: string;
}

export interface PlatoCarta {
    idproducto: number;
    nombre: string;
    preciounitario: number;
    idcategoria: number;
    categoriaNombre: string;
    idtipoproducto?: number | null;
    grupoCartaKey?: string;
    grupoCarta?: string;
    numero_carta?: number | null;
    imagen?: string | null;
    descripcion_carta?: string | null;
    modelo_3d_url?: string | null;
    mostrar_en_carta: boolean;
    disponible_hoy: boolean;
    popularidad?: number;
}

export interface SeccionCarta {
    key: string;
    nombre: string;
    count: number;
}

export interface ItemSolicitudMesa {
    idproducto: number;
    nombre: string;
    cantidad: number;
    preciounitario: number;
    subtotal: number;
    para_llevar: boolean;
    nota?: string;
    toppings?: Array<{ idtoppings: number; nombre: string }>;
}

export type EstadoSolicitudMesa = 'pendiente' | 'aceptado' | 'rechazado' | 'cancelado';

export interface SolicitudPedidoMesa {
    id?: number;
    idmesa?: number | null;
    numero_mesa: string;
    piso?: string;
    codigo_qr_usado?: string | null;
    nombre_cliente?: string | null;
    comentario?: string | null;
    items: ItemSolicitudMesa[];
    total: number;
    estado: EstadoSolicitudMesa;
    motivo_rechazo?: string | null;
    atendido_por?: string | null;
    idpedido_generado?: number | null;
    created_at?: string;
    updated_at?: string;
}

export type TipoSugerencia = 'sugerencia' | 'felicitacion' | 'reclamo';

export interface SugerenciaBuzon {
    id?: number;
    numero_mesa?: string | null;
    tipo: TipoSugerencia;
    calificacion: number;
    mensaje: string;
    nombre_contacto?: string | null;
    telefono_contacto?: string | null;
    leido?: boolean;
    created_at?: string;
}

export interface MesaQrInfo {
    idmesa?: number;
    numero: string;
    piso: string;
    codigo_qr: string;
    url: string;
}
