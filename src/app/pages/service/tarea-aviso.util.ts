/**
 * Utilidades de aviso (sonido, voz y notificación del navegador) compartidas por
 * la página de Tareas y por las alertas globales del layout.
 */

const STORAGE_VOZ_KEY = 'tareas_voz_activa';

let audioCtx: AudioContext | null = null;

export function vozTareasActiva(): boolean {
    try {
        const v = localStorage.getItem(STORAGE_VOZ_KEY);
        return v === null ? true : v === 'true';
    } catch {
        return true;
    }
}

export function guardarVozTareas(activa: boolean): void {
    try {
        localStorage.setItem(STORAGE_VOZ_KEY, String(activa));
    } catch {}
}

/** Campanita de dos notas (distinta al aviso de pagos para no confundirlas). */
export function reproducirSonidoTarea(): void {
    try {
        const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
        if (!AudioContextClass) return;
        if (!audioCtx) audioCtx = new AudioContextClass();
        if (audioCtx.state === 'suspended') audioCtx.resume();

        const ctx = audioCtx;
        const now = ctx.currentTime;
        [660, 523.25, 784].forEach((freq, idx) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(freq, now + idx * 0.16);
            gain.gain.setValueAtTime(0.0001, now + idx * 0.16);
            gain.gain.exponentialRampToValueAtTime(0.26, now + idx * 0.16 + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.16 + 0.5);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(now + idx * 0.16);
            osc.stop(now + idx * 0.16 + 0.55);
        });
    } catch {}
}

export function hablarTarea(texto: string): void {
    try {
        if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(texto);
        utter.lang = 'es-PE';
        utter.rate = 1;
        window.speechSynthesis.speak(utter);
    } catch {}
}

export function permisoNotificacionesNavegador(): NotificationPermission | 'unsupported' {
    return typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported';
}

export async function pedirPermisoNotificaciones(): Promise<NotificationPermission | 'unsupported'> {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
    try {
        return await Notification.requestPermission();
    } catch {
        return Notification.permission;
    }
}

/** Notificación del sistema (solo si el usuario la autorizó). */
export function notificarNavegador(titulo: string, cuerpo: string, etiqueta: string): void {
    try {
        if (typeof window === 'undefined' || !('Notification' in window) || Notification.permission !== 'granted') return;
        const n = new Notification(titulo, { body: cuerpo, tag: etiqueta, requireInteraction: true });
        n.onclick = () => {
            window.focus();
            n.close();
        };
    } catch {}
}
