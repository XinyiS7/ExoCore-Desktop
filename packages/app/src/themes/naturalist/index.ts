import type { ThemePackDefinition } from '../types';
import { themeAssetUrl } from '../assetUrl';
import {
  AttachClipSigil,
  BackArrow45Sigil,
  CaseExpandSigil,
  FolioCollapseSigil,
  FolioExpandSigil,
  MinimapSigil,
  NewChatStarSigil,
  PinScrollSigil,
  ProjectPapersSigil,
  SendNibSigil,
  SessionPromptSigil,
  SettingGearSigil,
  StampRingSigil,
  StopSquareSigil,
  TaxonPencilUnderline,
} from './sigils';
import './naturalist.css';

export const NATURALIST_THEME_PACK: ThemePackDefinition = {
  id: 'naturalist',
  label: '博物手稿 · Naturalist Manuscript',
  forcedTheme: 'light',
  themeColor: '#f7f0de',
  assets: {
    headerBanner: themeAssetUrl('themes/naturalist/header_snakes_only.webp'),
    userBubbleTopCorner: themeAssetUrl('themes/naturalist/leaf_branch_cutout.png'),
    userBubbleBottomCorner: themeAssetUrl('themes/naturalist/leaf_sprig_cutout.png'),
  },
  icons: {
    back: BackArrow45Sigil,
    newChat: NewChatStarSigil,
    projectFiles: ProjectPapersSigil,
    minimap: MinimapSigil,
    sessionSetting: SettingGearSigil,
    sessionPrompt: SessionPromptSigil,
    sessionPromptStamp: StampRingSigil,
    attach: AttachClipSigil,
    send: SendNibSigil,
    stop: StopSquareSigil,
    folioExpand: FolioExpandSigil,
    folioCollapse: FolioCollapseSigil,
    caseExpand: CaseExpandSigil,
    pinFolded: PinScrollSigil,
  },
  decor: {
    taxonUnderline: TaxonPencilUnderline,
    hideAura: true,
    foldedPinStyle: 'scroll',
    observationCaseFrame: 'themed',
    sheetPresentation: 'top-drop',
  },
};
