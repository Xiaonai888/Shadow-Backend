import {
  DictionaryError,
  actor,
  uuid,
  revision,
  object
} from './dictionaryValidation.js';

export function createDictionaryPublisher({
  repository,
  service
}) {
  if (
    !repository?.state ||
    !repository?.activate ||
    !service?.getArtifact
  ) {
    throw Error('Dictionary publisher dependencies required');
  }

  async function readManifest(state) {
    const generation = revision(state.generation);

    if (!state.active_release_id) {
      return null;
    }

    if (generation < 1) {
      throw new DictionaryError(
        'Invalid dictionary generation.',
        503
      );
    }

    const artifact = await service.getArtifact(
      uuid(state.active_release_id)
    );

    return {
      schema: 1,
      generation,
      releaseId: artifact.releaseId,
      sha256: artifact.sha256,
      byteLength: artifact.byteLength
    };
  }

  async function status() {
    const state = await repository.state();

    try {
      const manifest = await readManifest(state);

      return {
        state,
        publication: manifest ? 'published' : 'empty',
        manifest
      };
    } catch {
      return {
        state,
        publication: 'unavailable',
        manifest: null
      };
    }
  }

  async function reconcile() {
    const state = await repository.state();
    const manifest = await readManifest(state);

    return manifest
      ? { status: 'published', ...manifest }
      : {
          status: 'empty',
          generation: revision(state.generation),
          releaseId: null
        };
  }

  async function publish(
    admin,
    id,
    input,
    { rollback = false } = {}
  ) {
    const who = actor(admin);
    const releaseId = uuid(id);

    const expected = revision(
      object(input).expectedGeneration
    );

    const state = await repository.state();

    if (state.generation !== expected) {
      throw new DictionaryError(
        'Dictionary changed. Reload before retrying.',
        409,
        'DICTIONARY_CONFLICT'
      );
    }

    // Validate the immutable release before activation.
    const artifact = await service.getArtifact(releaseId);

    // Supabase is the only publication authority.
    const activation = await repository.activate(
      who,
      releaseId,
      expected,
      rollback
    );

    return {
      activation,
      publication: {
        status: 'published',
        schema: 1,
        generation: revision(activation.generation),
        releaseId,
        sha256: artifact.sha256,
        byteLength: artifact.byteLength
      }
    };
  }

  return Object.freeze({
    publish: (a, id, x) => publish(a, id, x),
    rollback: (a, id, x) =>
      publish(a, id, x, { rollback: true }),
    reconcile,
    status
  });
}
