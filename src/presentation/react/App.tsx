import { usePrivacyBattle } from '../privacy/PrivacyConsent';
import {RankedSearchIndicator} from '../ranked/GlobalRanked';
import {rankedOccupied,useRankedPresence} from '../ranked/rankedPresence';
import { PremiumMaintenance } from '../maintenance/PremiumMaintenance';
import {AudioRuntime} from '../audio/AudioRuntime';
import {ProfileAvatarButton} from '../profile/ProfileAvatarButton';
import {RankedAccess} from '../mobile/RankedAccess';
import {MobileProfile} from '../mobile/MobileProfile';
import {rankedAccessRequired} from '../mobile/mobileUx';
import {MobileShell,InterfaceSettings,activeMobileTab,type MobileTab} from '../mobile/MobileShell';
import {MobilePlay} from '../mobile/MobilePlay';
import {MobileHome} from '../mobile/MobileHome';
import {useInterfaceMode} from '../mobile/interfaceMode';
import {useMobileBalance} from '../mobile/useMobileBalance';
import {openAccountView} from './components/Account';
import {SocialDockButton} from '../social/SocialDockButton';
import { useCatalogCatchupNotice } from '../catalog/CatalogCatchup';
const CrystalModalQa = import.meta.env.DEV ? lazy(() => import('../shop/CrystalModalQa').then(m => ({default: m.CrystalModalQa}))) : null;
const SocialUxQa = import.meta.env.DEV ? lazy(() => import('../play/SocialUxQa').then(m => ({default: m.SocialUxQa}))) : null;
import {PlayHub} from '../play/PlayHub';
import {navigatePlay,usePlayMode,protectPlayBack} from '../play/navigation';
const SocialSidebar=lazy(()=>import('../social/SocialSidebar').then(m=>({default:m.SocialSidebar})));
import {socialBadge} from '../social/socialStore';
const CampaignSelectorQa = import.meta.env.DEV ? lazy(() => import('./components/CampaignSelectorQa').then(m => ({default: m.CampaignSelectorQa}))) : null;
const DialogueVisualQa = import.meta.env.DEV ? lazy(() => import('../dialogue/DialogueVisualQa').then(m => ({default: m.DialogueVisualQa}))) : null;
const ArcherReleaseControls = import.meta.env.DEV ? lazy(() => import('../qa/archer/ArcherReleaseControls').then(m => ({default: m.ArcherReleaseControls}))) : null;
const ArcherCampaignVisualLab = import.meta.env.DEV ? lazy(() => import('../qa/archer/ArcherCampaignVisualLab').then(m => ({default: m.ArcherCampaignVisualLab}))) : null;
import '../../styles/archer-hunt.css';
import { shapeshifterQaEnabled } from '../qa/shapeshifter/access';
const RealQaControls = import.meta.env.DEV ? lazy(() => import('../qa/shapeshifter/RealQaControls').then(m => ({default: m.RealQaControls}))) : null;
import { useBattleStore } from '../store/battleStore';
const BattleScreen = lazy(() => import('./screens/BattleScreen').then(m => ({default: m.BattleScreen})));
const ChampionSelect = lazy(() => import('./screens/ChampionSelect').then(m => ({default: m.ChampionSelect})));
const DeckBuilder = lazy(() => import('./screens/DeckBuilder').then(m => ({default: m.DeckBuilder})));
const VisualQaPanel = import.meta.env.DEV ? lazy(() => import('./components/VisualQaPanel').then(m => ({default: m.VisualQaPanel}))) : null;
import { AccountBootstrap, AccountNotice, AccountOverlay, CloudBanner, GuestGateDialog, ImportDialog } from './components/Account';
import { ChampionPrompts } from './components/ChampionOnboarding';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
const StoreScreen = lazy(() => import('../shop/StoreScreen').then(m => ({default: m.StoreScreen})));
const PvpScreen = lazy(() => import('../pvp/PvpScreen').then(m => ({default: m.PvpScreen})));
// Arcane Team Battles 1.0: private 2v2 (separate screen and room protocol).
const TeamScreen = lazy(() => import('../team/TeamScreen').then(m => ({default: m.TeamScreen})));
const SocialScreen = lazy(() => import('../social/SocialScreen').then(m => ({default: m.SocialScreen})));
import { SocialNotifications, SocialRuntime } from '../social/SocialEntry';
import { GiftNotifications, GiftRuntime } from '../gifts/GiftInbox';
import { useSocialStore } from '../social/socialStore';
import { BugReportButton } from '../support/BugReport';
import { PayPalResult } from '../shop/PayPalShop';
import { paypalReturnPending } from '../shop/paypalAvailability';
import { PaymentResult } from '../shop/PaymentResult';
import { requestBugReport } from '../support/reportContext';

export function App() {
  useCatalogCatchupNotice();
  const playMode=usePlayMode();
  const pvp=playMode==='pvp';
  const setPvp=(open:boolean)=>navigatePlay(open?'pvp':'hub');
  const [socialDrawer,setSocialDrawer]=useState(false);
  const socialCount=useSocialStore(socialBadge);
  // Remounts the PvP screen on a new invite room so it reconnects to the server's active room.
  const [pvpKey, setPvpKey] = useState('pvp');
  const shop=playMode==='store';
  const setShop=(open:boolean)=>navigatePlay(open?'store':'hub');
  useEffect(() => { const open = () => setShop(true); window.addEventListener('rpggo-open-crystals', open); return () => window.removeEventListener('rpggo-open-crystals', open); }, []);
  const social=playMode==='friends';
  const setSocial=(open:boolean)=>navigatePlay(open?'friends':'hub');
  const account = useBattleStore((s) => s.account);
  const screen = useBattleStore((s) => s.screen);
  const rankedActive=useRankedPresence(s=>s.busy||s.queue.state!=='IDLE');
  const inMatch = useBattleStore((s) => s.onlineCommand !== null);
  const battle=screen==='BATTLE'||inMatch;
  usePrivacyBattle(battle);
  const interfaceMode=useInterfaceMode(battle);
  const mobile=interfaceMode.applied==='mobile';
  const rankedEntryBlocked=rankedAccessRequired(mobile,pvp&&new URLSearchParams(location.search).get('queue')==='ranked',battle,account.status);
  const [interfaceSettings,setInterfaceSettings]=useState(false);
  const mobileBalance=useMobileBalance(mobile&&!battle,playMode);
  const navigateMobile=(tab:MobileTab)=>{
    const store=useBattleStore.getState();
    if(store.screen==='BATTLE'||store.onlineCommand)return;
    if(!navigatePlay(tab==='campaign'?'play':tab))return;
    if(tab!=='cards'&&store.screen!=='MENU')store.backToMenu();
  };
  // URL adapts the existing deck screen, not another inventory/router.
  useEffect(()=>{if(playMode==='cards'&&(screen==='MENU'||screen==='CHAMPIONS'))useBattleStore.getState().openDeckBuilder();},[playMode,screen]);
  useEffect(()=>{let previous=useBattleStore.getState().screen;return useBattleStore.subscribe(state=>{if(previous==='DECK'&&state.screen!=='DECK'&&state.screen!=='BATTLE'&&new URLSearchParams(location.search).get('mode')==='cards'){const url=new URL(location.href);url.searchParams.delete('mode');history.replaceState({},'',url);window.dispatchEvent(new Event('rpggo-play-route'));}previous=state.screen;});},[]);
  useEffect(()=>{const show=()=>setInterfaceSettings(true);window.addEventListener('rpggo-interface-settings',show);return()=>window.removeEventListener('rpggo-interface-settings',show);},[]);
  useEffect(()=>useBattleStore.subscribe(s=>{if(s.screen==='BATTLE'||s.onlineCommand!==null)setSocialDrawer(false);}),[]);
  const playUrl=useRef(location.href);
  useEffect(()=>{
    const remember=()=>{playUrl.current=location.href;};
    const back=()=>{const st=useBattleStore.getState();if(protectPlayBack(playUrl.current,st.screen==='BATTLE'||st.onlineCommand!==null))return;st.backToMenu();setSocialDrawer(false);remember();window.dispatchEvent(new Event('rpggo-play-route'));};
    window.addEventListener('rpggo-play-route',remember);window.addEventListener('popstate',back);
    return()=>{window.removeEventListener('rpggo-play-route',remember);window.removeEventListener('popstate',back);};
  },[]);
  const pvpOpen = useRef(pvp);
  const supportRequested = useRef(false);
  useEffect(() => {
    if (new URLSearchParams(location.search).get('commercial-support') === '1' && !supportRequested.current && account.status !== 'CONNECTING') {
      supportRequested.current = true;
      requestBugReport({ category: 'STORE' });
    }
  }, [account.status]);
  useEffect(() => {
    pvpOpen.current = pvp;
  }, [pvp]);
  // An invite we sent or accepted became a room: go to the PvP lobby.
  useEffect(
    () =>
      useSocialStore.subscribe((s, prev) => {
        if (!s.roomReady || s.roomReady === prev.roomReady) return;
        if(rankedOccupied()){s.toast('Cancela la búsqueda Ranked antes de abrir otra sala.');return;}
        const { code } = s.roomReady;
        s.consumeRoom();
        // Never yank a player out of a campaign battle: the room waits behind the PvP button.
        if (!pvpOpen.current && useBattleStore.getState().screen === 'BATTLE') {
          s.toast('Tu sala PvP está lista: abre PvP desde el menú.');
          return;
        }
        useBattleStore.getState().backToMenu();
        setPvpKey(code);
        setPvp(true);
      }),
    [],
  );
  const [chatFriend,setChatFriend]=useState<string|undefined>();
  const socialOpen = social && account.status === 'READY';
  const [paypalResultOpen,setPaypalResultOpen] = useState(() => paypalReturnPending());
  const homeVisible=screen==='MENU'&&!pvp&&!shop&&!socialOpen&&playMode==='hub'&&account.status!=='CONNECTING';
  if (import.meta.env.DEV && ['localhost','127.0.0.1','[::1]'].includes(location.hostname) && location.pathname === '/crystal-ux-qa' && CrystalModalQa) return <CrystalModalQa/>;
  if (import.meta.env.DEV && ['localhost','127.0.0.1','[::1]'].includes(location.hostname) && location.pathname === '/social-ux-qa' && SocialUxQa) return <SocialUxQa/>;
  if (import.meta.env.DEV && ['localhost','127.0.0.1','[::1]'].includes(location.hostname) && location.pathname === '/campaign-selector-qa' && CampaignSelectorQa) return <CampaignSelectorQa />;
  if (import.meta.env.DEV && ['localhost','127.0.0.1','[::1]'].includes(location.hostname) && location.pathname === '/dialogue-qa' && DialogueVisualQa) return <DialogueVisualQa />;
  return (
    <>
      <AudioRuntime/>
      <PremiumMaintenance/>
      {VisualQaPanel && <Suspense fallback={null}><VisualQaPanel /></Suspense>}
      {interfaceSettings&&<InterfaceSettings showHelp={mobile&&!battle} preference={interfaceMode.preference} pending={interfaceMode.pending} onClose={()=>setInterfaceSettings(false)}/>}
      <CloudBanner />
      <AccountNotice />
      <ImportDialog />
      <GuestGateDialog />
      {!pvp && !shop && !socialOpen && !paypalResultOpen && <ChampionPrompts key={screen} mobile={mobile}/>}
      <AccountOverlay />
      {RealQaControls && shapeshifterQaEnabled && screen !== 'BATTLE' && <Suspense fallback={null}><RealQaControls /></Suspense>}
      {ArcherReleaseControls && screen === 'BATTLE' && <Suspense fallback={null}><ArcherReleaseControls /></Suspense>}
      {ArcherCampaignVisualLab && <Suspense fallback={null}><ArcherCampaignVisualLab /></Suspense>}
      {(!homeVisible||mobile)&&<BugReportButton placement={battle||mobile?'hidden':'floating'}
        route={shop ? 'STORE' : pvp ? 'PVP' : socialOpen ? 'SOCIAL' : screen === 'BATTLE' ? 'BATTLE' : screen === 'DECK' ? 'DECK' : screen === 'CHAMPIONS' ? 'CHAMPIONS' : 'MENU'}
      />}
      <PaymentResult />
      <PayPalResult onClose={() => setPaypalResultOpen(false)} />
      <SocialRuntime />
      {!mobile&&screen!=='BATTLE'&&!inMatch&&(homeVisible||account.status==='READY')&&<SocialDockButton hidden={socialDrawer} count={socialCount} disabled={account.status!=='READY'} onClick={()=>setSocialDrawer(v=>!v)}/>}
      {socialDrawer&&account.status==='READY'&&screen!=='BATTLE'&&!inMatch&&<Suspense fallback={<p role="status">Abriendo amigos…</p>}><SocialSidebar initialFriend={chatFriend} onClose={()=>setSocialDrawer(false)} onProfile={username=>{setSocialDrawer(false);navigatePlay('friends',{friend:username});}}/></Suspense>}
      <GiftRuntime />
      <GiftNotifications quiet={inMatch || (!pvp && screen === 'BATTLE')} />
      <SocialNotifications
        suppressInvites={inMatch || socialOpen || socialDrawer || rankedActive}
        quiet={inMatch || (!pvp && screen === 'BATTLE')}
      />
      <MobileShell enabled={mobile&&!battle} active={activeMobileTab(playMode,screen)} balance={mobileBalance} onSettings={()=>setInterfaceSettings(true)} onNavigate={navigateMobile}>

      <RankedSearchIndicator/>
      {((pvp&&!rankedEntryBlocked)||account.status==='READY')&&<div hidden={!pvp||rankedEntryBlocked}><Suspense fallback={pvp?<p role="status">Cargando arena…</p>:null}><PvpScreen mobile={mobile} key={pvpKey} active={pvp} onExit={()=>{if(pvp)setPvp(false);}} onOpponentHistory={username=>navigatePlay('friends',{friend:username})}/></Suspense></div>}
      <Suspense fallback={<p className="mode-loading" role="status">Cargando modo…</p>}>
      {account.status === 'CONNECTING' && !pvp && !shop ? (
        <AccountBootstrap />
      ) : shop ? (
        <StoreScreen mobile={mobile}
          key={'username' in account ? account.username : 'guest'}
          onExit={() => setShop(false)}
        />
      ) : rankedEntryBlocked ? <RankedAccess connecting={account.status==='CONNECTING'}/> : pvp ? (
        null
      ) : playMode==='team' ? (
        account.status==='READY' ? <TeamScreen onExit={() => navigatePlay('pvp')} /> : <p role="status">Inicia sesión para jugar Batallas por Equipos.</p>
      ) : socialOpen ? (
        <SocialScreen onOpenChat={username=>{setChatFriend(username);setSocialDrawer(true);}} key={new URLSearchParams(location.search).get('friend')??'friends'} initialFriend={new URLSearchParams(location.search).get('friend')??undefined} onExit={() => setSocial(false)} />
      ) : screen === 'BATTLE' ? (
        <BattleScreen />
      ) : screen === 'DECK' ? (
        <DeckBuilder mobile={mobile}/>
      ) : screen === 'CHAMPIONS' ? (
        <ChampionSelect />
      ) : mobile&&playMode==='play' ? <MobilePlay/> : mobile&&playMode==='profile' ? <MobileProfile/> : playMode==='profile' ? (
        <section className="m2-profile-entry"><h1>Perfil</h1><div className="profile-personalization"><ProfileAvatarButton/><span>Avatar y marco</span></div><p>{'username' in account?account.username:'Invitado · progreso local'}</p><button onClick={()=>openAccountView(account.status==='READY'?'ACCOUNT':'ENTRY')}>Cuenta y ajustes</button><button onClick={()=>setInterfaceSettings(true)}>Configuración · Audio e interfaz</button><button onClick={()=>account.status==='READY'?navigatePlay('friends'):openAccountView('ENTRY')}>Amigos</button></section>
      ) : playMode==='cards' ? <section><p role="status">Selecciona un campeón disponible para abrir tus mazos.</p><button onClick={()=>useBattleStore.getState().openChampions()}>Elegir campeón</button></section> : mobile&&playMode==='hub' ? <MobileHome/> : (
        <PlayHub mobile={mobile} mode={playMode==='play'?'hub':playMode} onStore={()=>setShop(true)} utilities={homeVisible&&!mobile?<><BugReportButton route="MENU"/></>:undefined}/>
      )}
      </Suspense>
      </MobileShell>
    </>
  );
}
