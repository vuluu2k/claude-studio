/**
 * Minimal typed DI container.
 *
 * Deliberately not a decorator/reflect-metadata framework: constructor
 * injection through explicit factories keeps the wiring greppable, keeps
 * `packages/core` free of runtime dependencies, and makes every service
 * trivially constructible in a unit test without the container at all.
 */

import { type IDisposable, StudioError } from '@claude-studio/shared';

declare const SERVICE_BRAND: unique symbol;

/** Type-carrying key. The phantom field only exists at compile time. */
export interface ServiceIdentifier<T> {
  readonly description: string;
  readonly [SERVICE_BRAND]?: T;
}

export function createServiceId<T>(description: string): ServiceIdentifier<T> {
  return { description };
}

export interface IServiceResolver {
  get<T>(id: ServiceIdentifier<T>): T;
  tryGet<T>(id: ServiceIdentifier<T>): T | undefined;
  has(id: ServiceIdentifier<unknown>): boolean;
}

export type ServiceFactory<T> = (resolver: IServiceResolver) => T;

type Lifetime = 'singleton' | 'transient';

interface Registration<T> {
  readonly factory: ServiceFactory<T>;
  readonly lifetime: Lifetime;
  /** Container disposes instances it created, unless ownership stays with the caller. */
  readonly owned: boolean;
}

export interface RegisterOptions {
  /**
   * When true (default) the container disposes instances it created.
   * Set false for values whose lifetime is owned elsewhere (e.g. the VS Code
   * ExtensionContext), so the container never disposes something it borrowed.
   */
  readonly owned?: boolean;
}

export class ServiceContainer implements IServiceResolver, IDisposable {
  readonly #registrations = new Map<ServiceIdentifier<unknown>, Registration<unknown>>();
  readonly #singletons = new Map<ServiceIdentifier<unknown>, unknown>();
  /** Instances this container created and must dispose, newest last. */
  readonly #owned: IDisposable[] = [];
  /** Guards against A → B → A wiring, which would otherwise blow the stack. */
  readonly #resolutionStack: ServiceIdentifier<unknown>[] = [];
  readonly #parent: ServiceContainer | undefined;
  #disposed = false;

  constructor(parent?: ServiceContainer) {
    this.#parent = parent;
  }

  /** Registers an already-constructed value. Not owned by default: the caller made it. */
  registerValue<T>(id: ServiceIdentifier<T>, value: T, options: RegisterOptions = {}): this {
    this.#assertNotRegistered(id);
    this.#registrations.set(id, {
      factory: () => value,
      lifetime: 'singleton',
      owned: options.owned ?? false,
    });
    this.#singletons.set(id, value);
    if ((options.owned ?? false) && isDisposable(value)) {
      this.#owned.push(value);
    }
    return this;
  }

  /** Registers a lazily-constructed, cached service. */
  registerSingleton<T>(
    id: ServiceIdentifier<T>,
    factory: ServiceFactory<T>,
    options: RegisterOptions = {},
  ): this {
    this.#assertNotRegistered(id);
    this.#registrations.set(id, {
      factory: factory,
      lifetime: 'singleton',
      owned: options.owned ?? true,
    });
    return this;
  }

  /** Registers a service constructed fresh on every `get`. */
  registerTransient<T>(
    id: ServiceIdentifier<T>,
    factory: ServiceFactory<T>,
    options: RegisterOptions = {},
  ): this {
    this.#assertNotRegistered(id);
    this.#registrations.set(id, {
      factory: factory,
      lifetime: 'transient',
      owned: options.owned ?? true,
    });
    return this;
  }

  has(id: ServiceIdentifier<unknown>): boolean {
    return this.#registrations.has(id) || (this.#parent?.has(id) ?? false);
  }

  tryGet<T>(id: ServiceIdentifier<T>): T | undefined {
    return this.has(id) ? this.get(id) : undefined;
  }

  get<T>(id: ServiceIdentifier<T>): T {
    if (this.#disposed) {
      throw new StudioError(
        'container.not_registered',
        `Cannot resolve '${id.description}' from a disposed container`,
      );
    }

    const registration = this.#registrations.get(id) as Registration<T> | undefined;

    if (!registration) {
      if (this.#parent) {
        return this.#parent.get(id);
      }
      throw new StudioError(
        'container.not_registered',
        `No registration for service '${id.description}'`,
        { details: { service: id.description } },
      );
    }

    if (registration.lifetime === 'singleton' && this.#singletons.has(id)) {
      return this.#singletons.get(id) as T;
    }

    if (this.#resolutionStack.includes(id)) {
      const cycle = [...this.#resolutionStack, id].map((entry) => entry.description).join(' → ');
      throw new StudioError('container.circular', `Circular service dependency: ${cycle}`, {
        details: { cycle },
      });
    }

    this.#resolutionStack.push(id);
    let instance: T;
    try {
      instance = registration.factory(this);
    } finally {
      this.#resolutionStack.pop();
    }

    if (registration.lifetime === 'singleton') {
      this.#singletons.set(id, instance);
    }
    if (registration.owned && isDisposable(instance)) {
      this.#owned.push(instance);
    }
    return instance;
  }

  /**
   * Creates a child container that inherits registrations but owns its own
   * instances — used for per-run or per-webview scopes so a scope teardown
   * cannot dispose application-wide services.
   */
  createScope(): ServiceContainer {
    return new ServiceContainer(this);
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    // Reverse order: dependents are disposed before their dependencies.
    for (const instance of this.#owned.reverse()) {
      instance.dispose();
    }
    this.#owned.length = 0;
    this.#singletons.clear();
    this.#registrations.clear();
  }

  #assertNotRegistered(id: ServiceIdentifier<unknown>): void {
    if (this.#registrations.has(id)) {
      throw new StudioError(
        'container.not_registered',
        `Service '${id.description}' is already registered in this container`,
        { details: { service: id.description } },
      );
    }
  }
}

function isDisposable(value: unknown): value is IDisposable {
  return (
    typeof value === 'object' &&
    value !== null &&
    'dispose' in value &&
    typeof (value as IDisposable).dispose === 'function'
  );
}
