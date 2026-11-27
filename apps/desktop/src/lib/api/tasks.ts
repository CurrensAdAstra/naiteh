import { invoke } from "./invoke";

import type { TaskList } from "../types";

/** Every GFM task item in notes/ and journal/ (wiki: ipc-api "Tasks"). */
export function tasksList(): Promise<TaskList> {
  return invoke<TaskList>("tasks_list");
}
