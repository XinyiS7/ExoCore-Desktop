import {
  getCompatibleEndpoints,
  getMainRoles,
  type InitialSessionTarget,
  type ModelCatalog,
} from 'exo-shared/models';

/**
 * Model-first target switch (#192): the model always changes, the endpoint follows.
 * Keep the current endpoint if it serves the new model, else take that model's
 * foreground default, else leave it empty for an explicit choice.
 */
export function switchTargetModel(
  catalog: ModelCatalog | null | undefined,
  current: InitialSessionTarget,
  nextModel: string,
): InitialSessionTarget {
  const serves = (id: number | null | undefined) =>
    id != null && getCompatibleEndpoints(catalog, nextModel).some((endpoint) => endpoint.id === id);
  if (serves(current.endpoint)) return { model: nextModel, endpoint: current.endpoint };
  const fallback = getMainRoles(catalog).find((role) => role.model === nextModel)?.default_endpoint;
  return { model: nextModel, endpoint: serves(fallback) ? (fallback as number) : null };
}
