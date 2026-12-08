interface RepositorySelectionBindings {
  reconcileProjectSelection(selected: Float64Array, available: Float64Array): Float64Array;
  toggleProjectSelection(selected: Float64Array, projects: Float64Array, checked: boolean): Float64Array;
}

export function repositorySelection(bindings: RepositorySelectionBindings) {
  const ids = (values: readonly number[]) => Float64Array.from(values, value => typeof value === 'number' ? value : NaN);
  return {
    reconcileProjectSelection(selectedIds: readonly number[], availableIds: readonly number[]): number[] {
      return Array.from(bindings.reconcileProjectSelection(ids(selectedIds), ids(availableIds)));
    },
    toggleProjectSelection(selectedIds: readonly number[], projectIds: readonly number[], checked: boolean): number[] {
      return Array.from(bindings.toggleProjectSelection(ids(selectedIds), ids(projectIds), checked));
    }
  };
}

export function countHiddenProjectSelection(selectedIds: readonly number[], visibleIds: readonly number[]): number {
  const visible = new Set(visibleIds);
  return selectedIds.filter((id) => !visible.has(id)).length;
}
