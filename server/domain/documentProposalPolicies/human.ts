/** Campo que só a pessoa decide: a IA nunca propõe valor; no máximo aponta o trecho do documento que trata do assunto. */
export const human = (question: string, cue?: RegExp) => ({ mode: "human", question, ...(cue ? { cue } : {}) }) as const;
