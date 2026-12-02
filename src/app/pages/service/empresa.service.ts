import { Injectable } from '@angular/core';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { environment } from '../../../environments/environment';

export interface Empresa {
  id?: number;
  nombre_empresa: string;
  imagen?: string;
  fondo_carta?: string;
  ruc: string;
  direccion: string;
  celular: string;
  correo: string;
  sedes?: number;
  created_at?: string;
}

@Injectable({
  providedIn: 'root'
})
export class EmpresaService {
  private supabase: SupabaseClient;
  private cachedAll: { data: Empresa[] | null; error: any } | null = null;
  private inFlightAll: Promise<{ data: Empresa[] | null; error: any }> | null = null;

  constructor() {
    this.supabase = createClient(environment.supabaseUrl, environment.supabaseAnonKey);
  }

  private invalidarCache(): void {
    this.cachedAll = null;
    this.inFlightAll = null;
    try {
      localStorage.removeItem('willy_empresa_logo_cache_v1');
      localStorage.removeItem('logo');
    } catch {}
  }

  private isMissingFondoCartaError(error: any): boolean {
    const code = String(error?.code || '');
    const msg = String(error?.message || '').toLowerCase();
    return (
      code === '42703' ||
      code === 'PGRST204' ||
      (msg.includes('fondo_carta') && (msg.includes('does not exist') || msg.includes('could not find')))
    );
  }

  // GET ALL (con caché en memoria compartida para evitar descargas repetidas del logo)
  async getAll(forceRefresh: boolean = false) {
    if (!forceRefresh && this.cachedAll?.data) {
      return this.cachedAll;
    }
    if (!forceRefresh && this.inFlightAll) {
      return this.inFlightAll;
    }

    this.inFlightAll = (async () => {
      try {
        const { data, error } = await this.supabase
          .from('empresa')
          .select('*')
          .order('created_at', { ascending: false });

        const result = { data, error };
        if (!error && data) {
          this.cachedAll = result;
        }
        return result;
      } finally {
        this.inFlightAll = null;
      }
    })();

    return this.inFlightAll;
  }

  // GET BY ID
  async getById(id: number) {
    const { data, error } = await this.supabase
      .from('empresa')
      .select('*')
      .eq('id', id)
      .single();

    return { data, error };
  }

  // CREATE
  async create(empresa: Empresa) {
    let { data, error } = await this.supabase
      .from('empresa')
      .insert(empresa)
      .select();

    let missingFondoCartaColumn = false;
    if (error && this.isMissingFondoCartaError(error)) {
      missingFondoCartaColumn = true;
      const { fondo_carta: _, ...sinFondo } = empresa;
      const retry = await this.supabase.from('empresa').insert(sinFondo).select();
      data = retry.data;
      error = retry.error;
    }

    if (!error) this.invalidarCache();
    return { data, error, missingFondoCartaColumn };
  }

  // UPDATE
  async update(id: number, empresa: Partial<Empresa>) {
    let { data, error } = await this.supabase
      .from('empresa')
      .update(empresa)
      .eq('id', id)
      .select();

    let missingFondoCartaColumn = false;
    if (error && this.isMissingFondoCartaError(error)) {
      missingFondoCartaColumn = true;
      const { fondo_carta: _, ...sinFondo } = empresa;
      const retry = await this.supabase.from('empresa').update(sinFondo).eq('id', id).select();
      data = retry.data;
      error = retry.error;
    }

    if (!error) this.invalidarCache();
    return { data, error, missingFondoCartaColumn };
  }

  // DELETE
  async delete(id: number) {
    const { data, error } = await this.supabase
      .from('empresa')
      .delete()
      .eq('id', id)
      .select();

    if (!error) this.invalidarCache();
    return { data, error };
  }
}
