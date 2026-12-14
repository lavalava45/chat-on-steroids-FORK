import type { PluginSurface } from '../../shared/plugin-refresh.js';

/**
 * FORK maintenance boundary for the stable provider publication. Keep the
 * existing refresh rows, claims, and durable writes in plugin-refresh.ts.
 * A completed hold/release cycle can overlap one asynchronous write, even
 * when the final catalog is identical; the old epoch must not regain authority.
 */
export class RefreshPublicationFence {
  private readonly held = new Set<PluginSurface>();
  private readonly epochs = new Map<PluginSurface, object>();

  isHeld(surface: PluginSurface): boolean { return this.held.has(surface); }
  heldSurfaces(): Iterable<PluginSurface> { return this.held.values(); }
  epoch(surface: PluginSurface): object | undefined { return this.epochs.get(surface); }
  isCurrent(surface: PluginSurface, epoch: object | undefined): boolean {
    return !this.isHeld(surface) && this.epoch(surface) === epoch;
  }
  renew(surface: PluginSurface): void { this.epochs.set(surface, {}); }
  hold(surface: PluginSurface): boolean {
    if (this.isHeld(surface)) return false;
    this.renew(surface);
    this.held.add(surface);
    return true;
  }
  // Caller renews on release or publication replacement in the same sync turn.
  release(surface: PluginSurface): boolean { return this.held.delete(surface); }
  unpublish(surface: PluginSurface, maintenance: boolean): void {
    this.epochs.delete(surface);
    if (maintenance) this.held.add(surface);
    else this.held.delete(surface);
  }
  clear(): void { this.held.clear(); this.epochs.clear(); }
}
