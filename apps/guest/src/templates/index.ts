import type { TemplateId } from '@dinegrid/shared';
import { classic } from './classic';
import { neonChaat } from './neon';
import { thaliRoyale } from './thali';
import { ticketCounter } from './ticket';
import type { TemplateView } from './types';

/**
 * Every template's views, by id (D-208). A new template is one file here plus its styles
 * in templates.css; `Record<TemplateId, …>` makes the build fail until both registries
 * (this one and `TEMPLATES` in @dinegrid/shared) agree.
 */
export const TEMPLATE_VIEWS: Record<TemplateId, TemplateView> = {
  classic,
  'neon-chaat': neonChaat,
  'thali-royale': thaliRoyale,
  'ticket-counter': ticketCounter,
};

export { cartLabel, type TemplateView } from './types';
