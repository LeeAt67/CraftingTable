import type { KnowledgeModel } from "./knowledgeContracts";
import { apiKnowledgeModel } from "./apiKnowledgeModel";
import { fakeKnowledgeModel } from "./fakeKnowledgeModel";

export const knowledgeModel: KnowledgeModel =
  import.meta.env.VITE_DATA_SOURCE === "mock" || import.meta.env.MODE === "test"
    ? fakeKnowledgeModel
    : apiKnowledgeModel;
