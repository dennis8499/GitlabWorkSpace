import { hostWorkspaceCore } from '../wasm/host';
import type { HostNavigation, UiIntentField, UiIntentMetadata, UiIntentValues } from './uiIntentProtocol';

export interface UiIntentTicket extends UiIntentMetadata { field: UiIntentField; stale: boolean; }

/** Serializes only short mutations. Data reads run after acknowledgement. */
export class HostUiIntents {
  private readonly state = new (hostWorkspaceCore().HostUiIntentState)();
  private readonly tickets = new Map<UiIntentField, { serial: number; ticket: UiIntentTicket }>();
  private readonly queues = new Map<UiIntentField, Promise<unknown>>();

  get generation(): number { return this.state.generation; }

  register(field: UiIntentField, metadata: UiIntentMetadata): UiIntentTicket {
    const { serial, ...ticket } = this.state.register(field, metadata);
    const previous = this.tickets.get(field);
    if (previous?.serial === serial) return previous.ticket;
    if (!ticket.stale) this.tickets.set(field, { serial, ticket });
    return ticket;
  }

  current(ticket: UiIntentTicket): boolean {
    const previous = this.tickets.get(ticket.field);
    return previous?.ticket === ticket && this.state.current(ticket.field, previous.serial);
  }

  navigate(values: Partial<UiIntentValues>): HostNavigation {
    return { type: 'hostNavigation', generation: this.state.navigate(values), values };
  }

  async apply(ticket: UiIntentTicket, mutate: (current: () => boolean) => Promise<void>): Promise<boolean> {
    const previous = this.queues.get(ticket.field) ?? Promise.resolve();
    const task = previous.catch(() => undefined).then(async () => {
      if (!this.current(ticket)) return false;
      await mutate(() => this.current(ticket));
      return this.current(ticket);
    });
    this.queues.set(ticket.field, task);
    try { return await task; }
    finally { if (this.queues.get(ticket.field) === task) this.queues.delete(ticket.field); }
  }
}
