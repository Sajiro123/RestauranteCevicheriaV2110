import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterModule } from '@angular/router';
import { MenuService } from '../../pages/service/menu.service';

interface SidebarItem {
    label: string;
    icon: string;
    route: string;
    external: boolean;
    key: string;
}

interface SidebarSection {
    id: string;
    label: string;
    items: SidebarItem[];
}

/** Versión del caché del menú: súbela cuando cambien los menús/permisos para forzar recarga. */
const MENU_CACHE_VERSION = '4';

/**
 * Organización del sidebar por áreas de trabajo. Cada módulo (identificado por su ruta)
 * pertenece a una sección y se ordena con la posición indicada.
 */
const SECTION_DEFS: Array<{ id: string; label: string; routes: string[] }> = [
    { id: 'atencion', label: 'Atención', routes: ['uikit/mesas', 'carta-menu'] },
    { id: 'caja', label: 'Caja y Ventas', routes: ['uikit/apertura', 'caja', 'uikit/reportes'] },
    { id: 'gestion', label: 'Gestión', routes: ['tareas', 'productos', 'inventario', 'asistencia', 'carta-qr'] },
    { id: 'sistema', label: 'Sistema', routes: ['uikit/configuration', 'uikit/configuracion', 'configuracion'] }
];

const FALLBACK_ICONS: Record<string, string> = {
    'carta-menu': 'fa-solid fa-book-open',
    'carta-qr': 'pi pi-qrcode',
    tareas: 'pi pi-check-square',
    productos: 'fa-solid fa-bowl-food',
    inventario: 'pi pi-box'
};

@Component({
    selector: 'app-menu',
    standalone: true,
    imports: [CommonModule, RouterModule],
    template: `
        <ul class="layout-menu">
            <ng-container *ngFor="let section of sections">
                <li class="menu-section-title">
                    <span>{{ section.label }}</span>
                </li>
                <li *ngFor="let item of section.items" class="layout-menuitem menu-entry">
                    <a *ngIf="item.external" [href]="item.route" target="_blank" rel="noopener" class="layout-menuitem-link menu-entry__link" tabindex="0">
                        <i [ngClass]="item.icon" class="layout-menuitem-icon"></i>
                        <span class="layout-menuitem-text">{{ item.label }}</span>
                        <i class="pi pi-external-link menu-entry__ext"></i>
                    </a>
                    <a *ngIf="!item.external" [routerLink]="item.route" routerLinkActive="active-route menu-entry__link--active" class="layout-menuitem-link menu-entry__link" tabindex="0">
                        <i [ngClass]="item.icon" class="layout-menuitem-icon"></i>
                        <span class="layout-menuitem-text">{{ item.label }}</span>
                    </a>
                </li>
            </ng-container>
        </ul>
    `,
    styles: [
        `
            :host {
                display: block;
            }

            .menu-section-title {
                list-style: none;
                margin: 18px 0 6px;
                padding: 0 14px;
                font-size: 10.5px;
                font-weight: 800;
                letter-spacing: 0.12em;
                text-transform: uppercase;
                color: #94a3b8;
                display: flex;
                align-items: center;
                gap: 8px;
            }

            .menu-section-title:first-child {
                margin-top: 4px;
            }

            .menu-section-title::after {
                content: '';
                flex: 1;
                height: 1px;
                background: rgba(148, 163, 184, 0.28);
            }

            .menu-entry {
                list-style: none;
                margin-bottom: 2px;
            }

            .menu-entry__link {
                display: flex;
                align-items: center;
                gap: 10px;
                cursor: pointer;
                border-radius: 12px;
            }

            .menu-entry__link--active {
                font-weight: 800;
            }

            .menu-entry__ext {
                margin-left: auto;
                font-size: 11px;
                opacity: 0.55;
            }
        `
    ]
})
export class AppMenu implements OnInit {
    sections: SidebarSection[] = [];

    constructor(
        private menuService: MenuService,
        private router: Router
    ) {}

    async ngOnInit() {
        const idperfil = this.getIdPerfil();
        let menuData: any[] = [];

        const cachedVersion = localStorage.getItem('userMenuDataVersion');
        const storedMenuData = localStorage.getItem('userMenuData');

        if (storedMenuData && cachedVersion === MENU_CACHE_VERSION) {
            try {
                menuData = JSON.parse(storedMenuData);
            } catch {
                menuData = [];
            }
        }
        if (!Array.isArray(menuData) || menuData.length === 0) {
            menuData = await this.fetchMenuData(idperfil);
        }

        this.sections = this.buildSections(menuData, idperfil);
    }

    private getIdPerfil(): number {
        try {
            return Number(JSON.parse(localStorage.getItem('currentUser') || '{}').idperfil) || 0;
        } catch {
            return 0;
        }
    }

    private async fetchMenuData(idperfil: number): Promise<any[]> {
        const { data, error } = await this.menuService.getMenuByPerfil(idperfil);
        if (error) {
            console.error('Error cargando menús:', error);
            return [];
        }
        const menuData = data || [];
        localStorage.setItem('userMenuData', JSON.stringify(menuData));
        localStorage.setItem('userMenuDataVersion', MENU_CACHE_VERSION);
        return menuData;
    }

    private normalizarRuta(ruta: string): string {
        return String(ruta || '')
            .trim()
            .replace(/^\/+/, '')
            .toLowerCase();
    }

    private buildSections(menuData: any[], idperfil: number): SidebarSection[] {
        const items: SidebarItem[] = [];
        const seen = new Set<string>();

        for (const m of menuData || []) {
            const menu = m?.menu;
            if (!menu || menu.activo === false) continue;
            const rawRoute = String(menu.ruta || '').trim();
            if (!rawRoute || rawRoute === '#') continue;

            const external = /^https?:\/\//i.test(rawRoute);
            const key = external ? rawRoute.toLowerCase() : this.normalizarRuta(rawRoute);
            if (seen.has(key)) continue;
            seen.add(key);

            items.push({
                label: menu.nombre,
                icon: menu.icono || FALLBACK_ICONS[key] || 'pi pi-circle',
                route: external ? rawRoute : '/' + rawRoute.replace(/^\/+/, ''),
                external,
                key
            });
        }

        // El Administrador siempre ve Tareas, Carta, Productos, Carta QR e Inventario aunque falte el permiso en BD
        if (idperfil === 1) {
            const forced: Array<{ key: string; label: string }> = [
                { key: 'tareas', label: 'Tareas' },
                { key: 'carta-menu', label: 'Carta' },
                { key: 'productos', label: 'Productos' },
                { key: 'carta-qr', label: 'Carta QR y Buzón' },
                { key: 'inventario', label: 'Inventario' }
            ];
            for (const f of forced) {
                if (!seen.has(f.key)) {
                    seen.add(f.key);
                    items.push({
                        label: f.label,
                        icon: FALLBACK_ICONS[f.key],
                        route: '/' + f.key,
                        external: false,
                        key: f.key
                    });
                }
            }
        }

        const used = new Set<string>();
        const sections: SidebarSection[] = [];

        for (const def of SECTION_DEFS) {
            const sectionItems: SidebarItem[] = [];
            for (const routeKey of def.routes) {
                const found = items.find((it) => it.key === routeKey && !used.has(it.key));
                if (found) {
                    sectionItems.push(found);
                    used.add(found.key);
                }
            }
            if (sectionItems.length > 0) {
                sections.push({ id: def.id, label: def.label, items: sectionItems });
            }
        }

        // Cualquier módulo nuevo creado desde "Estructura del Menú" cae en "Otros"
        const rest = items.filter((it) => !used.has(it.key));
        if (rest.length > 0) {
            // Enlaces externos (ej. Sistema Gastos) pertenecen a Gestión
            const gestion = sections.find((s) => s.id === 'gestion');
            const externos = rest.filter((it) => it.external);
            const otros = rest.filter((it) => !it.external);
            if (externos.length > 0) {
                if (gestion) gestion.items.push(...externos);
                else sections.push({ id: 'gestion', label: 'Gestión', items: externos });
            }
            if (otros.length > 0) {
                sections.push({ id: 'otros', label: 'Otros', items: otros });
            }
        }

        return sections;
    }
}
