import { createPortal } from 'react-dom';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { battleSnapshot, consentSnapshot, hideConsentDuringBattle, markPrivacyGameReady, privacyGameReady, openConsentPreferences, saveConsent, subscribeConsent, subscribePrivacyBattle } from './consent';
import '../../styles/privacy-consent.css';
export function usePrivacyBattle(active: boolean) { useLayoutEffect(() => { markPrivacyGameReady(); return active ? hideConsentDuringBattle() : undefined; }, [active]); }
export function CookiePreferencesButton() {
  const battle = useSyncExternalStore(subscribePrivacyBattle, battleSnapshot);
  return battle ? null : <button type="button" className="privacy-link" onClick={openConsentPreferences}>Preferencias de cookies</button>;
}
export function PrivacyConsent({ game = false }: { game?: boolean }) {
  const consent = useSyncExternalStore(subscribeConsent, consentSnapshot);
  const battle = useSyncExternalStore(subscribePrivacyBattle, battleSnapshot);
  const ready = useSyncExternalStore(subscribePrivacyBattle, privacyGameReady);
  const [preferences, setPreferences] = useState(false);
  const [analytics, setAnalytics] = useState(false);
  const [sessionOnly, setSessionOnly] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const [host, setHost] = useState<HTMLElement>(() => document.body);
  useEffect(() => {
    const open = () => { setAnalytics(consentSnapshot()?.analytics ?? false); setPreferences(true); };
    window.addEventListener('rpggo:privacy-preferences', open);
    return () => window.removeEventListener('rpggo:privacy-preferences', open);
  }, []);
  const visible = !battle && (!game || ready) && (!consent || preferences);
  // Native modal dialogs make outside content inert. Place the non-modal notice inside the
  // topmost open dialog while it is present; never remove its backdrop or change its semantics.
  useLayoutEffect(() => {
    if (!visible) return;
    const sync = () => { const dialogs = document.querySelectorAll<HTMLDialogElement>('dialog[open]'); setHost(dialogs.item(dialogs.length - 1) ?? document.body); };
    sync(); const observer = new MutationObserver(sync);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
    return () => observer.disconnect();
  }, [visible]);
  useLayoutEffect(() => {
    if (!visible || !panel.current) return;
    const root = document.documentElement;
    const update = () => root.style.setProperty('--privacy-footer-space', `${panel.current!.getBoundingClientRect().height + 24}px`);
    update(); const observer = new ResizeObserver(update); observer.observe(panel.current);
    return () => { observer.disconnect(); root.style.removeProperty('--privacy-footer-space'); };
  }, [visible, host]);
  const decide = (allowed: boolean) => { setSessionOnly(!saveConsent(allowed)); setPreferences(false); };
  if (battle || (game && !ready)) return null;
  return <>
    {consent && !preferences && <div className={`privacy-reopen ${game ? 'is-game' : ''}`}>
      {game && <CookiePreferencesButton />}
      {sessionOnly && <span role="status">Preferencia aplicada en esta página. El navegador no permite guardarla.</span>}
    </div>}
    {visible && createPortal(<aside ref={panel} className={`privacy-shell ${game ? 'is-game' : ''}`} aria-label="Privacidad y consentimiento" onKeyDown={e => { if (e.key === 'Escape' && preferences) setPreferences(false); }}>
      <div className="privacy-copy">
        <span className="privacy-eyebrow">RPG GO TACTICS · PRIVACIDAD</span>
        <h2>Tu privacidad importa</h2>
        <p>Utilizamos cookies y tecnologías similares necesarias para el funcionamiento del juego. Con tu autorización, también podemos utilizar herramientas de análisis para mejorar tu experiencia en RPG-GO Tactics.</p>
        <nav aria-label="Información de privacidad"><a href="/privacy">Política de privacidad</a><a href="/cookies">Política de cookies</a></nav>
      </div>
      {preferences && <div className="privacy-categories">
        <label><input type="checkbox" checked disabled /><span><strong>Necesarias · siempre activas</strong><small>Autenticación, seguridad, sesión y funcionamiento esencial, incluidas las preferencias que eliges.</small></span></label>
        <label><input type="checkbox" checked={analytics} onChange={e => setAnalytics(e.target.checked)} /><span><strong>Analíticas · opcionales</strong><small>Permitir herramientas de análisis. Actualmente no hay proveedores analíticos opcionales integrados; esta elección no inicia ningún servicio.</small></span></label>
        <p>Puedes retirar el consentimiento con «Rechazar opcionales». Tu cuenta y el progreso del juego se conservan.</p>
      </div>}
      <div className="privacy-actions">
        {preferences ? <button type="button" onClick={() => decide(analytics)}>Guardar preferencias</button> : <button type="button" onClick={() => { setAnalytics(consent?.analytics ?? false); setPreferences(true); }}>Configurar preferencias</button>}
        <button type="button" className="privacy-choice" onClick={() => decide(false)}>Rechazar opcionales</button>
        <button type="button" className="privacy-choice" onClick={() => decide(true)}>Aceptar todas</button>
        {preferences && consent && <button type="button" className="privacy-close" onClick={() => setPreferences(false)}>Cerrar sin guardar</button>}
      </div>
    </aside>, host)}
  </>;
}
