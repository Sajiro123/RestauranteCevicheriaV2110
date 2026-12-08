import { Component } from '@angular/core';
import { ToppingsComponent } from './toppings/toppings.component';
import { ProductosComponent } from './productos/productos.component';
import { PersonalComponent } from './personal/personal.component';
import { ClientesComponent } from './clientes/clientes.component';
import { VouchersComponent } from './vouchers/vouchers.component';
import { UsuarioComponent } from './administracion/usuario.component';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ImportsModule } from '../../imports';
import { PerfilPermisosComponent } from './menu/perfil-permisos/perfil-permisos.component';
import MenuListComponent from './menu/menu-list/menu-list.component';
import { Router, RouterModule } from '@angular/router';
import { AperturasComponent } from './aperturas/aperturas.component';
import { ComprasComponent } from './compras/compras.component';
import { ReportePlatosComponent } from './reporte-platos/reporte-platos.component';
import { AjustesImpresionComponent } from './ajustes/ajustes-impresion.component';

/** Perfiles del sistema (tabla `perfil`). */
const PERFIL_ADMIN = 1;
const PERFIL_MOZO = 2;
const PERFIL_COCINERO = 3;
const PERFIL_CAJERO = 4;

const NOMBRES_PERFIL: Record<number, string> = {
    [PERFIL_ADMIN]: 'Administrador',
    [PERFIL_MOZO]: 'Mozo',
    [PERFIL_COCINERO]: 'Cocinero',
    [PERFIL_CAJERO]: 'Cajero'
};

interface ModuloConfig {
    titulo: string;
    desc: string;
    icono: string;
    color: string;
    /** Abre el submódulo dentro de esta misma pantalla */
    inline?: string;
    /** Navega a otra ruta del sistema */
    route?: string;
    query?: Record<string, string>;
    /** Perfiles autorizados. Vacío = todos los que lleguen a Configuración */
    perfiles?: number[];
}

interface SeccionConfig {
    titulo: string;
    sub: string;
    icono: string;
    iconoClase: string;
    clase: string;
    perfiles?: number[];
    modulos: ModuloConfig[];
}

@Component({
    selector: 'app-configuracion',
    imports: [
        ToppingsComponent,
        ProductosComponent,
        PersonalComponent,
        ClientesComponent,
        VouchersComponent,
        UsuarioComponent,
        MenuListComponent,
        PerfilPermisosComponent,
        AperturasComponent,
        ComprasComponent,
        ReportePlatosComponent,
        AjustesImpresionComponent,
        CommonModule,
        FormsModule,
        ImportsModule,
        RouterModule
    ],
    templateUrl: './configuracion.component.html',
    styleUrl: './configuracion.component.scss'
})
export class ConfiguracionComponent {
    selector: boolean = false;
    seleccciontext: string = '';
    idperfil: number = 0;
    nombrePerfil: string = '';

    /**
     * Configuración organizada por área de trabajo.
     * (Platos, categorías y toppings viven ahora en el menú "Carta").
     */
    private readonly secciones: SeccionConfig[] = [
        {
            titulo: 'Operación del Local',
            sub: 'Impresoras, clientes, vouchers y compras',
            icono: 'fa-solid fa-store',
            iconoClase: 'icon-restaurante',
            clase: 'card-restaurante',
            perfiles: [PERFIL_ADMIN, PERFIL_CAJERO],
            modulos: [
                { titulo: 'Productos y Menú', desc: 'Platos, precios, fotos, modelo 3D y categorías', icono: 'fa-solid fa-bowl-food', color: 'icon-amber', inline: 'productos', perfiles: [PERFIL_ADMIN] },
                { titulo: 'Topping Platos', desc: 'Toppings y preferencias por plato', icono: 'fa-solid fa-flask', color: 'icon-teal', inline: 'toppings', perfiles: [PERFIL_ADMIN] },
                { titulo: 'Ajustes de Impresoras', desc: 'Cocina (Bluetooth) y Caja (USB) en 1 clic', icono: 'fa-solid fa-print', color: 'icon-blue', inline: 'ajustes-impresion' },
                { titulo: 'Directorio de Clientes', desc: 'Historial de clientes, teléfonos y delivery', icono: 'fa-solid fa-address-book', color: 'icon-green', inline: 'clientes' },
                { titulo: 'Vouchers y Descuentos', desc: 'Vales de delivery y descuentos', icono: 'fa-solid fa-ticket', color: 'icon-purple', inline: 'vouchers' },
                { titulo: 'Lista de Compras', desc: 'Suministros e insumos del restaurante', icono: 'fa-solid fa-cart-shopping', color: 'icon-rose', inline: 'compras' },
                { titulo: 'Datos de la Empresa', desc: 'Nombre, RUC, logo, dirección y contacto', icono: 'fa-solid fa-building', color: 'icon-navy', route: '/empresa', perfiles: [PERFIL_ADMIN] }
            ]
        },
        {
            titulo: 'Equipo y Accesos',
            sub: 'Personal, usuarios y permisos por perfil',
            icono: 'fa-solid fa-shield-halved',
            iconoClase: 'icon-admin',
            clase: 'card-admin',
            perfiles: [PERFIL_ADMIN],
            modulos: [
                { titulo: 'Personal y Colaboradores', desc: 'Empleados, mozos y turnos de trabajo', icono: 'fa-solid fa-users', color: 'icon-blue', inline: 'personal' },
                { titulo: 'Usuarios del Sistema', desc: 'Credenciales, perfiles y accesos', icono: 'fa-solid fa-user-gear', color: 'icon-navy', inline: 'usuarios' },
                { titulo: 'Permisos por Perfil', desc: 'Qué módulos ve Administrador, Mozo y Cajero', icono: 'fa-solid fa-lock', color: 'icon-violet', inline: 'menuperfil' },
                { titulo: 'Estructura del Menú', desc: 'Módulos, rutas e íconos del sistema', icono: 'fa-solid fa-list-check', color: 'icon-indigo', inline: 'menulista' }
            ]
        },
        {
            titulo: 'Caja y Finanzas',
            sub: 'Caja, aperturas y nómina',
            icono: 'fa-solid fa-file-invoice-dollar',
            iconoClase: 'icon-contabilidad',
            clase: 'card-contabilidad',
            perfiles: [PERFIL_ADMIN],
            modulos: [
                { titulo: 'Caja', desc: 'Control semanal, arqueos, ingresos y gastos', icono: 'fa-solid fa-cash-register', color: 'icon-amber', route: '/caja' },
                { titulo: 'Apertura de Caja', desc: 'Apertura y cierre de turnos del cajero', icono: 'fa-solid fa-lock-open', color: 'icon-teal', route: '/uikit/apertura' },
                { titulo: 'Historial de Aperturas', desc: 'Turnos pasados y arqueos', icono: 'fa-solid fa-clock-rotate-left', color: 'icon-amber', inline: 'aperturas' },
                { titulo: 'Gestión de Planilla', desc: 'Nóminas, sueldos y adelantos', icono: 'fa-solid fa-money-check-dollar', color: 'icon-emerald', route: '/planilla' }
            ]
        },
        {
            titulo: 'Reportes',
            sub: 'Ventas, platos y comprobantes SUNAT',
            icono: 'fa-solid fa-chart-pie',
            iconoClase: 'icon-reportes',
            clase: 'card-reportes',
            perfiles: [PERFIL_ADMIN, PERFIL_CAJERO],
            modulos: [
                { titulo: 'Reporte de Ventas', desc: 'Consolidado diario y mensual, pagos y gastos', icono: 'fa-solid fa-chart-line', color: 'icon-blue', route: '/uikit/reportes' },
                { titulo: 'Platos Vendidos', desc: 'Ranking de platos y bebidas con mayor salida', icono: 'fa-solid fa-ranking-star', color: 'icon-amber', inline: 'reporte-platos' },
                { titulo: 'Comprobantes SUNAT', desc: 'Boletas, facturas, notas y resúmenes diarios', icono: 'fa-solid fa-file-invoice-dollar', color: 'icon-emerald', route: '/uikit/reportes', query: { tab: 'sunat' } }
            ]
        }
    ];

    constructor(private router: Router) {
        try {
            const currentUser = JSON.parse(localStorage.getItem('currentUser') || '{}');
            this.idperfil = Number(currentUser.idperfil) || 0;
        } catch (e) {
            this.idperfil = 0;
        }
        this.nombrePerfil = NOMBRES_PERFIL[this.idperfil] || '';
    }

    private autorizado(perfiles?: number[]): boolean {
        return !perfiles || perfiles.length === 0 || perfiles.includes(this.idperfil);
    }

    get seccionesVisibles(): SeccionConfig[] {
        return this.secciones
            .filter((s) => this.autorizado(s.perfiles))
            .map((s) => ({ ...s, modulos: s.modulos.filter((m) => this.autorizado(m.perfiles)) }))
            .filter((s) => s.modulos.length > 0);
    }

    abrirModulo(mod: ModuloConfig): void {
        if (mod.inline) {
            this.seleccciontext = mod.inline;
            this.selector = true;
            return;
        }
        if (mod.route) {
            this.router.navigate([mod.route], mod.query ? { queryParams: mod.query } : undefined);
        }
    }
}
