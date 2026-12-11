import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

const ZONA = 'America/Lima';

interface CanalResultado {
    ok: boolean;
    error?: string;
    requiereVentana24h?: boolean;
}

function jsonResp(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
}

function normalizarTelefono(raw: string | null | undefined): string {
    const digitos = String(raw || '').replace(/\D/g, '');
    if (!digitos) return '';
    if (digitos.length === 9 && digitos.startsWith('9')) {
        return `51${digitos}`;
    }
    return digitos;
}

function fechaHoyLima(): string {
    return new Date().toLocaleDateString('en-CA', { timeZone: ZONA });
}

function fechaAyerLima(): string {
    const [y, m, d] = fechaHoyLima().split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

function fechaEnLimaDesdeIso(iso: string | null | undefined): string {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString('en-CA', { timeZone: ZONA });
}

function diaSemanaIso(fecha: string): number {
    const [y, m, d] = fecha.split('-').map(Number);
    const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return day === 0 ? 7 : day;
}

function correspondeRepetirEnFecha(t: any, fecha: string): boolean {
    if (t.repeticion === 'diaria') return true;
    if (t.repeticion === 'semanal') {
        const dias = Array.isArray(t.repeticion_dias) && t.repeticion_dias.length > 0
            ? t.repeticion_dias.map(Number)
            : t.fecha_limite
              ? [diaSemanaIso(String(t.fecha_limite).slice(0, 10))]
              : [];
        return dias.includes(diaSemanaIso(fecha));
    }
    if (t.repeticion === 'mensual') {
        const diaCfg = Number(t.repeticion_dia_mes || (t.fecha_limite ? String(t.fecha_limite).slice(8, 10) : 0));
        if (!diaCfg) return false;
        const [y, m, d] = fecha.split('-').map(Number);
        const ultimoDia = new Date(Date.UTC(y, m, 0)).getUTCDate();
        return d === Math.min(diaCfg, ultimoDia);
    }
    return false;
}

function horaAhoraLima(): string {
    return new Date().toLocaleTimeString('en-GB', {
        timeZone: ZONA,
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
    });
}

function escapeHtml(text: string): string {
    return String(text || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function formatearFechaCorta(fecha: string): string {
    const [y, m, d] = fecha.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('es-PE', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        timeZone: 'UTC'
    });
}

async function enviarWhatsApp(telefonoRaw: string, texto: string, resumenTemplate?: string): Promise<CanalResultado> {
    const token = Deno.env.get('WHATSAPP_ACCESS_TOKEN') || '';
    const envPhoneId = Deno.env.get('WHATSAPP_PHONE_NUMBER_ID') || '';
    const phoneId = envPhoneId && envPhoneId !== '1089514050604081' ? envPhoneId : '1411155722076604';
    const templateName = Deno.env.get('WHATSAPP_REMINDER_TEMPLATE') || '';
    const templateLang = Deno.env.get('WHATSAPP_REMINDER_TEMPLATE_LANG') || 'es';

    const to = normalizarTelefono(telefonoRaw);
    if (!to) {
        return { ok: false, error: 'Número de WhatsApp no configurado.' };
    }
    if (!token) {
        return { ok: false, error: 'Falta el secreto WHATSAPP_ACCESS_TOKEN en Supabase Edge Functions.' };
    }

    try {
        const res = await fetch(`https://graph.facebook.com/v22.0/${phoneId}/messages`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                messaging_product: 'whatsapp',
                to,
                type: 'text',
                text: { body: texto.slice(0, 4096) }
            })
        });
        const data = await res.json();

        if (!data?.error) {
            return { ok: true };
        }

        const errCode = Number(data.error?.code || 0);
        const errMsg = String(data.error?.message || 'Error en WhatsApp Cloud API');

        // Error 131047 = ventana de 24 horas cerrada (requiere que el usuario escriba primero o usar template aprobado)
        if (errCode === 131047) {
            if (templateName) {
                const tplRes = await fetch(`https://graph.facebook.com/v22.0/${phoneId}/messages`, {
                    method: 'POST',
                    headers: {
                        Authorization: `Bearer ${token}`,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        messaging_product: 'whatsapp',
                        to,
                        type: 'template',
                        template: {
                            name: templateName,
                            language: { code: templateLang },
                            components: [
                                {
                                    type: 'body',
                                    parameters: [{ type: 'text', text: (resumenTemplate || texto).slice(0, 900) }]
                                }
                            ]
                        }
                    })
                });
                const tplData = await tplRes.json();
                if (!tplData?.error) {
                    return { ok: true };
                }
            }
            return {
                ok: false,
                requiereVentana24h: true,
                error: 'Meta exige que escribas un "Hola" al WhatsApp del restaurante para abrir la ventana de 24h (o configurar WHATSAPP_REMINDER_TEMPLATE).'
            };
        }

        return { ok: false, error: `Meta WhatsApp (${errCode || res.status}): ${errMsg}` };
    } catch (err: any) {
        return { ok: false, error: err?.message || 'No se pudo conectar con Meta WhatsApp API' };
    }
}

async function enviarEmail(destinatario: string, asunto: string, html: string, textoPlano: string): Promise<CanalResultado> {
    const apiKey = Deno.env.get('RESEND_API_KEY') || '';
    const from = Deno.env.get('RESEND_FROM_EMAIL') || 'Recordatorios Restaurante <onboarding@resend.dev>';
    const to = String(destinatario || '').trim();

    if (!to || !to.includes('@')) {
        return { ok: false, error: 'Correo destino inválido o vacío.' };
    }
    if (!apiKey) {
        return {
            ok: false,
            error: 'Falta configurar RESEND_API_KEY en Supabase > Edge Functions > Secrets para enviar correos.'
        };
    }

    try {
        const res = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${apiKey}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                from,
                to: [to],
                subject: asunto,
                html,
                text: textoPlano
            })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            return { ok: false, error: data?.message || `Error Resend HTTP ${res.status}` };
        }
        return { ok: true };
    } catch (err: any) {
        return { ok: false, error: err?.message || 'Error conectando con servicio de correo' };
    }
}

function textoTareaWhatsApp(t: any): string {
    const prio = t.prioridad === 'alta' ? '🔴 *PRIORIDAD ALTA*\n' : '';
    const fecha = t.fecha_limite ? formatearFechaCorta(String(t.fecha_limite).slice(0, 10)) : 'Hoy';
    const hora = t.hora_limite ? ` a las ${String(t.hora_limite).slice(0, 5)}` : '';
    const desc = t.descripcion ? `\n📝 ${t.descripcion}` : '';
    const resp = t.responsable ? `\n👤 Responsable: ${t.responsable}` : '';
    let itemsTexto = '';
    if (Array.isArray(t.checklist) && t.checklist.length > 0) {
        const pendientes = t.checklist.filter((c: any) => !c?.hecho);
        if (pendientes.length > 0) {
            itemsTexto = '\n\n*Pendiente en lista:*\n' + pendientes.map((c: any) => `• ${c.texto}`).join('\n');
        }
    }
    return `🔔 *Recordatorio de Tarea*\n${prio}\n*${t.titulo}*\n⏰ ${fecha}${hora}\n📂 ${t.categoria || 'otro'}${resp}${desc}${itemsTexto}\n\n_Marca como hecha cuando la completes en el sistema._`;
}

function htmlTareaEmail(t: any): { asunto: string; html: string; texto: string } {
    const fecha = t.fecha_limite ? formatearFechaCorta(String(t.fecha_limite).slice(0, 10)) : 'Sin fecha';
    const hora = t.hora_limite ? ` · ${String(t.hora_limite).slice(0, 5)}` : '';
    const asunto = `🔔 Recordatorio: ${t.titulo}`;
    const checklistHtml =
        Array.isArray(t.checklist) && t.checklist.length > 0
            ? `<ul style="margin:12px 0;padding-left:18px;color:#334155;">${t.checklist
                  .map((c: any) => `<li style="${c.hecho ? 'text-decoration:line-through;color:#94a3b8;' : ''}">${escapeHtml(c.texto)}</li>`)
                  .join('')}</ul>`
            : '';
    const html = `
      <div style="font-family:Segoe UI,Arial,sans-serif;max-width:520px;margin:0 auto;padding:20px;border:1px solid #e2e8f0;border-radius:12px;background:#ffffff;">
        <div style="font-size:12px;font-weight:700;color:#0f766e;text-transform:uppercase;letter-spacing:0.06em;">Recordatorio de Tarea</div>
        <h2 style="margin:8px 0 4px;color:#0f172a;font-size:20px;">${escapeHtml(t.titulo)}</h2>
        <p style="margin:0 0 12px;color:#64748b;font-size:13px;">⏰ ${escapeHtml(fecha + hora)} · 📂 ${escapeHtml(t.categoria || 'otro')} · Prioridad ${escapeHtml(t.prioridad || 'media')}</p>
        ${t.descripcion ? `<p style="margin:0 0 12px;color:#334155;font-size:14px;background:#f8fafc;padding:10px 12px;border-radius:8px;">${escapeHtml(t.descripcion)}</p>` : ''}
        ${checklistHtml}
        ${t.responsable ? `<p style="margin:8px 0 0;color:#475569;font-size:13px;">👤 Responsable: <strong>${escapeHtml(t.responsable)}</strong></p>` : ''}
      </div>
    `;
    const texto = `Recordatorio: ${t.titulo}\nCuándo: ${fecha}${hora}\nCategoría: ${t.categoria || 'otro'}\n${t.descripcion || ''}`;
    return { asunto, html, texto };
}

function resumenDiarioContenido(vencidas: any[], deHoy: any[]): { wa: string; asunto: string; html: string; texto: string } {
    const total = vencidas.length + deHoy.length;
    const lineasWa: string[] = [`📋 *Resumen de Tareas (${total} pendiente${total === 1 ? '' : 's'})*`];
    if (vencidas.length > 0) {
        lineasWa.push('\n⚠️ *Vencidas:*');
        vencidas.slice(0, 10).forEach((t) => lineasWa.push(`• ${t.titulo} _(${formatearFechaCorta(String(t.fecha_limite).slice(0, 10))})_`));
    }
    if (deHoy.length > 0) {
        lineasWa.push('\n☀️ *Para hoy:*');
        deHoy.slice(0, 10).forEach((t) => {
            const h = t.hora_limite ? ` (${String(t.hora_limite).slice(0, 5)})` : '';
            lineasWa.push(`• ${t.titulo}${h}`);
        });
    }

    const renderList = (items: any[], color: string) =>
        items
            .map((t) => {
                const extra = t.hora_limite ? ` · ${String(t.hora_limite).slice(0, 5)}` : '';
                return `<li style="margin-bottom:6px;color:#0f172a;"><strong>${escapeHtml(t.titulo)}</strong> <span style="color:${color};font-size:12px;">${escapeHtml(
                    formatearFechaCorta(String(t.fecha_limite).slice(0, 10)) + extra
                )}</span></li>`;
            })
            .join('');

    const html = `
      <div style="font-family:Segoe UI,Arial,sans-serif;max-width:540px;margin:0 auto;padding:20px;border:1px solid #e2e8f0;border-radius:12px;background:#ffffff;">
        <h2 style="margin:0 0 12px;color:#0f766e;font-size:19px;">📋 Tienes ${total} tarea(s) para revisar</h2>
        ${vencidas.length > 0 ? `<h3 style="margin:14px 0 6px;color:#be123c;font-size:14px;">⚠️ Vencidas (${vencidas.length})</h3><ul style="padding-left:18px;margin:0;">${renderList(vencidas, '#be123c')}</ul>` : ''}
        ${deHoy.length > 0 ? `<h3 style="margin:14px 0 6px;color:#b45309;font-size:14px;">☀️ Para hoy (${deHoy.length})</h3><ul style="padding-left:18px;margin:0;">${renderList(deHoy, '#b45309')}</ul>` : ''}
      </div>
    `;

    const wa = lineasWa.join('\n');
    return {
        wa,
        asunto: `📋 Tienes ${total} tarea(s) pendiente(s) hoy`,
        html,
        texto: wa.replace(/\*/g, '').replace(/_/g, '')
    };
}

Deno.serve(async (req: Request) => {
    if (req.method === 'OPTIONS') {
        return new Response(null, { headers: corsHeaders });
    }
    if (req.method !== 'POST') {
        return jsonResp({ ok: false, error: 'Usa método POST.' }, 405);
    }

    try {
        const body = await req.json().catch(() => ({}));
        const accion = String(body.accion || 'procesar_pendientes');

        const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
        const supabaseKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || Deno.env.get('SUPABASE_ANON_KEY') || '';
        const supabase = createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false } });

        const { data: cfg } = await supabase.from('tarea_notificacion_config').select('*').eq('id', 1).maybeSingle();

        // 1. Prueba directa de WhatsApp
        if (accion === 'probar_whatsapp') {
            const tel = body.telefono ?? cfg?.whatsapp_telefono ?? '';
            const resWa = await enviarWhatsApp(
                tel,
                '🔔 *Prueba de recordatorios*\n\n¡Listo! Tus recordatorios de tareas (compras, mantenimiento, etc.) llegarán aquí automáticamente.',
                'Prueba de recordatorios de tareas'
            );
            return jsonResp({ ok: resWa.ok, whatsapp: resWa });
        }

        // 2. Prueba directa de Correo
        if (accion === 'probar_email') {
            const correo = body.email ?? cfg?.email_destino ?? '';
            const resEmail = await enviarEmail(
                correo,
                '🔔 Prueba de recordatorios de tareas',
                `<div style="font-family:Segoe UI,Arial,sans-serif;padding:20px;border:1px solid #e2e8f0;border-radius:12px;">
                    <h2 style="margin:0 0 8px;color:#0f766e;">¡Tus recordatorios por correo están activos!</h2>
                    <p style="margin:0;color:#334155;">Cuando llegue la hora de una tarea pendiente o en tu resumen diario, recibirás un correo como este.</p>
                </div>`,
                '¡Tus recordatorios por correo están activos!'
            );
            return jsonResp({ ok: resEmail.ok, email: resEmail });
        }

        if (!cfg) {
            return jsonResp({ ok: false, error: 'Falta ejecutar la migración de tarea_notificacion_config en Supabase.' }, 400);
        }

        // 3. Enviar una tarea específica (manual o desde alerta en vivo)
        if (accion === 'enviar_tarea') {
            const idtarea = Number(body.idtarea);
            const forzar = Boolean(body.forzar);
            const canal = String(body.canal || 'ambos');
            if (!idtarea) return jsonResp({ ok: false, error: 'Falta idtarea.' }, 400);

            const { data: tarea, error: tErr } = await supabase
                .from('tarea')
                .select('*')
                .eq('idtarea', idtarea)
                .is('deleted', null)
                .maybeSingle();

            if (tErr || !tarea) {
                return jsonResp({ ok: false, error: tErr?.message || 'Tarea no encontrada.' }, 404);
            }

            const resultado: { ok: boolean; whatsapp?: CanalResultado; email?: CanalResultado } = { ok: false };
            const updates: Record<string, string> = {};

            const usarWa = (canal === 'ambos' || canal === 'whatsapp') && cfg.whatsapp_activo && (forzar || (tarea.notificar_whatsapp && !tarea.ultimo_envio_whatsapp));
            const usarEm = (canal === 'ambos' || canal === 'email') && cfg.email_activo && (forzar || (tarea.notificar_email && !tarea.ultimo_envio_email));

            if (usarWa) {
                resultado.whatsapp = await enviarWhatsApp(cfg.whatsapp_telefono, textoTareaWhatsApp(tarea), tarea.titulo);
                if (resultado.whatsapp.ok) updates.ultimo_envio_whatsapp = new Date().toISOString();
            }
            if (usarEm) {
                const msg = htmlTareaEmail(tarea);
                resultado.email = await enviarEmail(cfg.email_destino, msg.asunto, msg.html, msg.texto);
                if (resultado.email.ok) updates.ultimo_envio_email = new Date().toISOString();
            }

            if (Object.keys(updates).length > 0) {
                await supabase.from('tarea').update(updates).eq('idtarea', idtarea);
            }

            resultado.ok = Boolean(resultado.whatsapp?.ok || resultado.email?.ok);
            return jsonResp(resultado);
        }

        // 4. Procesar todas las tareas pendientes (llamado por pg_cron cada 5 min)
        if (!cfg.whatsapp_activo && !cfg.email_activo) {
            return jsonResp({ ok: true, omitido: 'WhatsApp y Correo están desactivados.' });
        }

        const hoy = fechaHoyLima();
        const ahora = horaAhoraLima();
        const ahoraMs = Date.now();

        // Reactivar tareas repetitivas completadas en días anteriores cuando hoy vuelve a tocar
        const { data: hechasRepetitivas } = await supabase
            .from('tarea')
            .select('*')
            .eq('estado', 'hecha')
            .neq('repeticion', 'ninguna')
            .is('deleted', null);

        for (const hr of hechasRepetitivas || []) {
            const fechaHecha = fechaEnLimaDesdeIso(hr.completada_at);
            if (!fechaHecha || fechaHecha >= hoy) continue;
            if (!correspondeRepetirEnFecha(hr, hoy)) continue;
            await supabase
                .from('tarea')
                .update({
                    estado: 'pendiente',
                    fecha_limite: hoy,
                    completada_at: null,
                    completada_por: null,
                    pospuesta_hasta: null,
                    ultimo_envio_whatsapp: null,
                    ultimo_envio_email: null
                })
                .eq('idtarea', hr.idtarea);
        }

        const { data: pendientes, error: pErr } = await supabase
            .from('tarea')
            .select('*')
            .eq('estado', 'pendiente')
            .is('deleted', null);

        if (pErr) {
            return jsonResp({ ok: false, error: pErr.message }, 500);
        }

        const lista = pendientes || [];
        let enviadosWa = 0;
        let enviadosEmail = 0;
        let resumenEnviado = false;

        // A) Resumen diario a partir de config.hora_resumen
        const horaResumen = String(cfg.hora_resumen || '08:30').slice(0, 5);
        const ultimoResumen = cfg.ultimo_resumen_fecha ? String(cfg.ultimo_resumen_fecha).slice(0, 10) : '';
        if (horaAhoraLima() >= horaResumen && ultimoResumen !== hoy) {
            const vencidas = lista.filter(
                (t) => t.fecha_limite && (String(t.fecha_limite).slice(0, 10) < hoy || (String(t.fecha_limite).slice(0, 10) === hoy && t.hora_limite && String(t.hora_limite).slice(0, 5) < ahora))
            );
            const deHoy = lista.filter(
                (t) => t.fecha_limite && String(t.fecha_limite).slice(0, 10) === hoy && (!t.hora_limite || String(t.hora_limite).slice(0, 5) >= ahora)
            );
            if (vencidas.length + deHoy.length > 0) {
                const msg = resumenDiarioContenido(vencidas, deHoy);
                let algunoOk = false;
                if (cfg.whatsapp_activo) {
                    const r = await enviarWhatsApp(cfg.whatsapp_telefono, msg.wa, msg.asunto);
                    if (r.ok) {
                        enviadosWa++;
                        algunoOk = true;
                    }
                }
                if (cfg.email_activo) {
                    const r = await enviarEmail(cfg.email_destino, msg.asunto, msg.html, msg.texto);
                    if (r.ok) {
                        enviadosEmail++;
                        algunoOk = true;
                    }
                }
                if (algunoOk) {
                    resumenEnviado = true;
                    await supabase.from('tarea_notificacion_config').update({ ultimo_resumen_fecha: hoy }).eq('id', 1);
                }
            } else {
                // Sin pendientes hoy: marcar igual para no reevaluar en cada ciclo
                await supabase.from('tarea_notificacion_config').update({ ultimo_resumen_fecha: hoy }).eq('id', 1);
            }
        }

        // B) Recordatorios puntuales cuando llega la hora límite (hoy o pendiente no enviado de ayer tras medianoche)
        const ayer = fechaAyerLima();
        for (const t of lista) {
            const fecha = t.fecha_limite ? String(t.fecha_limite).slice(0, 10) : '';
            const hora = t.hora_limite ? String(t.hora_limite).slice(0, 5) : '';
            if (!hora) continue;
            const tocaHoy = fecha === hoy && hora <= ahora;
            const pendienteDeAyer = fecha === ayer && !t.ultimo_envio_whatsapp && !t.ultimo_envio_email;
            if (!tocaHoy && !pendienteDeAyer) continue;
            if (t.pospuesta_hasta && new Date(t.pospuesta_hasta).getTime() > ahoraMs) continue;

            const updates: Record<string, string> = {};
            if (cfg.whatsapp_activo && t.notificar_whatsapp && !t.ultimo_envio_whatsapp) {
                const r = await enviarWhatsApp(cfg.whatsapp_telefono, textoTareaWhatsApp(t), t.titulo);
                if (r.ok) {
                    updates.ultimo_envio_whatsapp = new Date().toISOString();
                    enviadosWa++;
                }
            }
            if (cfg.email_activo && t.notificar_email && !t.ultimo_envio_email) {
                const msg = htmlTareaEmail(t);
                const r = await enviarEmail(cfg.email_destino, msg.asunto, msg.html, msg.texto);
                if (r.ok) {
                    updates.ultimo_envio_email = new Date().toISOString();
                    enviadosEmail++;
                }
            }
            if (Object.keys(updates).length > 0) {
                await supabase.from('tarea').update(updates).eq('idtarea', t.idtarea);
            }
        }

        return jsonResp({ ok: true, resumenEnviado, enviadosWa, enviadosEmail });
    } catch (err: any) {
        return jsonResp({ ok: false, error: err?.message || 'Error interno' }, 500);
    }
});
