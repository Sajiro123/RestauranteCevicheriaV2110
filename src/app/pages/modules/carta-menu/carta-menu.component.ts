import { CommonModule } from '@angular/common';
import { ChangeDetectorRef, Component, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { PlatoCarta } from '../../../model/CartaCliente';
import { CartaClienteService } from '../../service/carta-cliente.service';
import { ProductosComponent } from '../configuracion/productos/productos.component';
import { ToppingsComponent } from '../configuracion/toppings/toppings.component';

type TabCarta = 'consulta' | 'platos' | 'toppings' | 'digital';

@Component({
    selector: 'app-carta-menu',
    standalone: true,
    imports: [CommonModule, FormsModule, RouterModule, ProductosComponent, ToppingsComponent],
    templateUrl: './carta-menu.component.html',
    styleUrls: ['./carta-menu.component.scss']
})
export class CartaMenuComponent implements OnInit {
    idperfil = 0;
    tab: TabCarta = 'consulta';

    cargando = true;
    platos: PlatoCarta[] = [];
    categorias: Array<{ idcategoria: number; nombre: string }> = [];
    categoriaActiva: 'todos' | number = 'todos';
    busqueda = '';
    platoExpandido: PlatoCarta | null = null;

    constructor(
        private cartaService: CartaClienteService,
        private cd: ChangeDetectorRef
    ) {
        try {
            this.idperfil = Number(JSON.parse(localStorage.getItem('currentUser') || '{}').idperfil) || 0;
        } catch {
            this.idperfil = 0;
        }
    }

    get esAdmin(): boolean {
        return this.idperfil === 1;
    }

    async ngOnInit(): Promise<void> {
        await this.cargarCarta();
    }

    async cargarCarta(): Promise<void> {
        this.cargando = true;
        try {
            const cat = await this.cartaService.obtenerCatalogoCartaPublica();
            this.platos = cat.platos;
            this.categorias = cat.categorias;
        } catch (err) {
            console.error('[CartaMenu] Error cargando carta:', err);
        } finally {
            this.cargando = false;
            this.cd.detectChanges();
        }
    }

    cambiarTab(tab: TabCarta): void {
        this.tab = tab;
        if (tab === 'consulta') {
            this.cargarCarta();
        }
    }

    private normalizar(s: string): string {
        return (s || '')
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .trim();
    }

    get platosFiltrados(): PlatoCarta[] {
        const q = this.normalizar(this.busqueda);
        let lista = this.platos;
        if (q) {
            return lista.filter(
                (p) =>
                    this.normalizar(p.nombre).includes(q) ||
                    this.normalizar(p.categoriaNombre).includes(q) ||
                    String(p.numero_carta || '').includes(q)
            );
        }
        if (this.categoriaActiva !== 'todos') {
            lista = lista.filter((p) => p.idcategoria === this.categoriaActiva);
        }
        return lista;
    }

    contarCategoria(id: number): number {
        return this.platos.filter((p) => p.idcategoria === id).length;
    }

    abrirCartaPublica(): void {
        window.open(window.location.origin + '/carta', '_blank', 'noopener,noreferrer');
    }

    expandirPlato(plato: PlatoCarta): void {
        this.platoExpandido = plato;
    }

    cerrarExpandido(): void {
        this.platoExpandido = null;
    }
}
