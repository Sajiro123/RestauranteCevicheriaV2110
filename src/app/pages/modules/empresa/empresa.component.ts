import { Component, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ConfigCartaCliente } from '../../../model/CartaCliente';
import { ImportsModule } from '../../imports';
import { CartaClienteService } from '../../service/carta-cliente.service';
import { Empresa, EmpresaService } from '../../service/empresa.service';

@Component({
    selector: 'app-empresa',
    standalone: true,
    imports: [ImportsModule, FormsModule],
    templateUrl: './empresa.component.html',
    styleUrl: './empresa.component.scss'
})
export class EmpresaComponent implements OnInit {
    form: Empresa = this.resetForm();
    cartaConfig: ConfigCartaCliente | null = null;
    logoCarta: string = '';

    loading: boolean = false;
    saving: boolean = false;
    procesandoLogo: boolean = false;
    procesandoLogoCarta: boolean = false;
    mensaje: string = '';
    mensajeTipo: 'ok' | 'err' = 'ok';
    private mensajeTimer: any = null;

    constructor(
        private empresaService: EmpresaService,
        private cartaService: CartaClienteService
    ) {}

    ngOnInit(): void {
        this.loadData();
    }

    async loadData() {
        this.loading = true;
        try {
            const [empRes, cartaRes] = await Promise.all([
                this.empresaService.getAll(),
                this.cartaService.obtenerConfigCarta()
            ]);

            if (empRes.data && empRes.data.length > 0) {
                this.form = { ...empRes.data[0] };
            } else {
                this.form = this.resetForm();
            }

            this.cartaConfig = cartaRes.config;
            const localLogoCarta = localStorage.getItem('logo_carta') || '';
            this.logoCarta = this.form.fondo_carta || cartaRes.config?.portada_url || localLogoCarta || '';
        } catch (error) {
            console.error('Error loading empresa:', error);
            this.form = this.resetForm();
            this.logoCarta = localStorage.getItem('logo_carta') || '';
        } finally {
            this.loading = false;
        }
    }

    resetForm(): Empresa {
        return {
            nombre_empresa: '',
            imagen: localStorage.getItem('logo') || '',
            ruc: '',
            direccion: '',
            celular: '',
            correo: '',
            sedes: 0
        };
    }

    onFileSelected(event: Event, tipo: 'empresa' | 'carta' = 'empresa') {
        const input = event.target as HTMLInputElement;
        const file = input?.files?.[0];
        if (!file) return;

        const validTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
        if (!validTypes.includes(file.type)) {
            this.mostrarMensaje('Selecciona una imagen válida (JPG, PNG, GIF o WEBP).', 'err');
            input.value = '';
            return;
        }

        if (file.size > 5 * 1024 * 1024) {
            this.mostrarMensaje('La imagen supera los 5 MB permitidos.', 'err');
            input.value = '';
            return;
        }

        if (tipo === 'carta') {
            this.cargarLogoCarta(file, input);
        } else {
            this.cargarLogoEmpresa(file, input);
        }
    }

    private cargarLogoEmpresa(file: File, input: HTMLInputElement): void {
        this.procesandoLogo = true;
        const reader = new FileReader();
        reader.onerror = () => {
            this.procesandoLogo = false;
            this.mostrarMensaje('No se pudo leer la imagen.', 'err');
        };
        reader.onload = async (e: any) => {
            try {
                const optimizada = await this.optimizarLogo(String(e.target.result), 512);
                localStorage.removeItem('empresa_logo');
                try {
                    localStorage.setItem('logo', optimizada);
                } catch {}
                this.form.imagen = optimizada;
                this.mostrarMensaje('Logo cargado. Presiona "Guardar cambios" para aplicarlo.', 'ok');
            } finally {
                this.procesandoLogo = false;
                input.value = '';
            }
        };
        reader.readAsDataURL(file);
    }

    private async cargarLogoCarta(file: File, input: HTMLInputElement): Promise<void> {
        this.procesandoLogoCarta = true;
        try {
            const { url } = await this.cartaService.subirImagenPortada(file);
            this.logoCarta = url;
            if (this.cartaConfig) {
                this.cartaConfig.portada_url = url;
            }
            try {
                localStorage.setItem('logo_carta', url);
            } catch {}
            this.mostrarMensaje('Fondo de Carta cargado. Presiona "Guardar cambios" para registrarlo.', 'ok');
        } catch (err: any) {
            this.mostrarMensaje(err?.message || 'No se pudo procesar el Fondo de Carta.', 'err');
        } finally {
            this.procesandoLogoCarta = false;
            input.value = '';
        }
    }

    /** Redimensiona el logo conservando transparencia, para que cargue rápido en POS y carta QR. */
    private optimizarLogo(dataUrl: string, maxDim: number = 512): Promise<string> {
        return new Promise((resolve) => {
            const img = new Image();
            img.onload = () => {
                try {
                    let w = img.naturalWidth || img.width;
                    let h = img.naturalHeight || img.height;
                    if (w > maxDim || h > maxDim) {
                        if (w >= h) {
                            h = Math.max(1, Math.round((h * maxDim) / w));
                            w = maxDim;
                        } else {
                            w = Math.max(1, Math.round((w * maxDim) / h));
                            h = maxDim;
                        }
                    }
                    const canvas = document.createElement('canvas');
                    canvas.width = w;
                    canvas.height = h;
                    const ctx = canvas.getContext('2d');
                    if (!ctx) return resolve(dataUrl);
                    ctx.drawImage(img, 0, 0, w, h);
                    const webp = canvas.toDataURL('image/webp', 0.92);
                    const out = webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/png');
                    resolve(out.length < dataUrl.length ? out : dataUrl);
                } catch {
                    resolve(dataUrl);
                }
            };
            img.onerror = () => resolve(dataUrl);
            img.src = dataUrl;
        });
    }

    async save() {
        if (!this.form.nombre_empresa?.trim()) {
            this.mostrarMensaje('El nombre de la empresa es obligatorio.', 'err');
            return;
        }
        this.saving = true;
        try {
            this.form.fondo_carta = this.logoCarta || '';
            const empResult: any = this.form.id
                ? await this.empresaService.update(this.form.id, this.form)
                : await this.empresaService.create(this.form);

            if (empResult?.error) throw empResult.error;

            if (this.cartaConfig) {
                this.cartaConfig.nombre_local = this.form.nombre_empresa.trim();
                this.cartaConfig.whatsapp_numero = this.form.celular || this.cartaConfig.whatsapp_numero || '';
                this.cartaConfig.portada_url = this.logoCarta || '';
                await this.cartaService.guardarConfigCarta(this.cartaConfig);
            }

            localStorage.setItem('nombre_empresa', this.form.nombre_empresa);
            localStorage.setItem('empresa_ruc', this.form.ruc || '');
            localStorage.setItem('empresa_direccion', this.form.direccion || '');
            localStorage.setItem('empresa_celular', this.form.celular || '');

            await this.loadData();
            if (empResult?.missingFondoCartaColumn) {
                this.mostrarMensaje(
                    'Datos guardados. Para registrar también el fondo en la tabla empresa, ejecuta la migración 20261202000000_add_fondo_carta_to_empresa.sql.',
                    'ok'
                );
            } else {
                this.mostrarMensaje('Datos de la empresa y fondo de la carta guardados correctamente.', 'ok');
            }
        } catch (error) {
            console.error('Error saving empresa:', error);
            this.mostrarMensaje('No se pudieron guardar los datos. Intenta nuevamente.', 'err');
        } finally {
            this.saving = false;
        }
    }

    clearLogo(tipo: 'empresa' | 'carta' = 'empresa') {
        if (tipo === 'carta') {
            localStorage.removeItem('logo_carta');
            this.logoCarta = '';
            this.form.fondo_carta = '';
            if (this.cartaConfig) {
                this.cartaConfig.portada_url = '';
            }
            this.mostrarMensaje('Fondo de la carta quitado. Presiona "Guardar cambios" para confirmarlo.', 'ok');
            return;
        }

        localStorage.removeItem('logo');
        this.form.imagen = '';
        this.mostrarMensaje('Logo quitado. Presiona "Guardar cambios" para confirmarlo.', 'ok');
    }

    private mostrarMensaje(texto: string, tipo: 'ok' | 'err'): void {
        this.mensaje = texto;
        this.mensajeTipo = tipo;
        if (this.mensajeTimer) clearTimeout(this.mensajeTimer);
        this.mensajeTimer = setTimeout(() => (this.mensaje = ''), 4500);
    }

    get hasCustomLogo(): boolean {
        return !!localStorage.getItem('logo') || !!this.form.imagen;
    }

    get hasLogoCarta(): boolean {
        return !!this.logoCarta;
    }
}
