import { ISSUE_CYCLE, ISSUE_DUPLICATE_ID, ISSUE_ORPHAN_DEPENDENCY } from "./constants.js";

function compareIds(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function indexTasks(tasks) {
  const byId = new Map();
  const duplicates = [];
  for (const task of tasks) {
    if (byId.has(task.id)) {
      duplicates.push(task.id);
      continue;
    }
    byId.set(task.id, task);
  }
  duplicates.sort(compareIds);
  return { byId, duplicates: [...new Set(duplicates)] };
}

export function findOrphanDependencies(byId) {
  const orphans = [];
  const ids = [...byId.keys()].sort(compareIds);
  for (const id of ids) {
    const task = byId.get(id);
    for (const depId of task.dependsOn) {
      if (!byId.has(depId)) {
        orphans.push({ taskId: id, missingId: depId });
      }
    }
  }
  return orphans;
}

export function buildAdjacency(byId) {
  const successors = new Map();
  const indegree = new Map();
  for (const id of byId.keys()) {
    successors.set(id, []);
    indegree.set(id, 0);
  }
  for (const [id, task] of byId.entries()) {
    for (const depId of task.dependsOn) {
      if (!byId.has(depId)) {
        continue;
      }
      successors.get(depId).push(id);
      indegree.set(id, indegree.get(id) + 1);
    }
  }
  for (const list of successors.values()) {
    list.sort(compareIds);
  }
  return { successors, indegree };
}

export function topologicalOrder(byId) {
  const { successors, indegree } = buildAdjacency(byId);
  const ready = [...indegree.entries()]
    .filter(([, degree]) => degree === 0)
    .map(([id]) => id)
    .sort(compareIds);

  const order = [];
  while (ready.length > 0) {
    const id = ready.shift();
    order.push(id);
    for (const succ of successors.get(id)) {
      const next = indegree.get(succ) - 1;
      indegree.set(succ, next);
      if (next === 0) {
        ready.push(succ);
        ready.sort(compareIds);
      }
    }
  }

  const cyclic = order.length !== byId.size;
  const remaining = [...byId.keys()].filter((id) => !order.includes(id)).sort(compareIds);
  return {
    order,
    cyclic,
    cycleNodes: remaining,
    successors,
  };
}

export function findCyclePath(byId, cycleNodes) {
  if (cycleNodes.length === 0) {
    return [];
  }
  const allowed = new Set(cycleNodes);
  const start = cycleNodes[0];
  const stack = [];
  const visiting = new Set();
  const visited = new Set();

  function dfs(id) {
    visiting.add(id);
    stack.push(id);
    const task = byId.get(id);
    const deps = [...task.dependsOn].filter((dep) => allowed.has(dep)).sort(compareIds);
    for (const dep of deps) {
      if (visiting.has(dep)) {
        const idx = stack.indexOf(dep);
        return [...stack.slice(idx), dep];
      }
      if (!visited.has(dep)) {
        const found = dfs(dep);
        if (found) {
          return found;
        }
      }
    }
    stack.pop();
    visiting.delete(id);
    visited.add(id);
    return null;
  }

  return dfs(start) ?? [...cycleNodes, cycleNodes[0]];
}

export function collectStructuralIssues({ duplicates, orphans, cyclic, cyclePath }) {
  const issues = [];
  for (const id of duplicates) {
    issues.push({
      code: ISSUE_DUPLICATE_ID,
      taskId: id,
      message: `Identificador duplicado: ${id}`,
    });
  }
  for (const orphan of orphans) {
    issues.push({
      code: ISSUE_ORPHAN_DEPENDENCY,
      taskId: orphan.taskId,
      missingId: orphan.missingId,
      message: `La tarea ${orphan.taskId} depende de un identificador inexistente`,
    });
  }
  if (cyclic) {
    issues.push({
      code: ISSUE_CYCLE,
      path: cyclePath,
      message: "El grafo contiene al menos un ciclo de dependencias",
    });
  }
  return issues;
}
