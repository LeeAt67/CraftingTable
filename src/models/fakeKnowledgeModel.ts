import { KnowledgeUnavailableError } from "./apiKnowledgeModel";
import type { KnowledgeModel } from "./knowledgeContracts";

export const fakeKnowledgeModel: KnowledgeModel = {
  search: async () => {
    throw new KnowledgeUnavailableError();
  },
  status: async () => {
    throw new KnowledgeUnavailableError();
  },
  sync: async () => {
    throw new KnowledgeUnavailableError();
  },
  retry: async () => {
    throw new KnowledgeUnavailableError();
  },
};
