export class Story {
  constructor(jsonStringOrObject: string | Record<string, any>);
  readonly canContinue: boolean;
  readonly currentText: string | null;
  readonly currentChoices: Array<{ index: number; text: string; tags?: string[] }>;
  readonly currentTags: string[] | null;
  readonly state: { ToJson(): string; LoadJson(json: string): void };
  readonly variablesState: Record<string, any>;
  Continue(): string | null;
  ContinueMaximally(): string;
  ChooseChoiceIndex(choiceIdx: number): void;
  ChoosePathString(path: string, resetCallstack?: boolean, args?: any[]): void;
  BindExternalFunction(funcName: string, func: (...args: any[]) => any, lookaheadSafe?: boolean): void;
  EvaluateFunction(functionName: string, args?: any[], returnTextOutput?: boolean): any;
  ResetState(): void;
}
export class Compiler {
  constructor(inputString: string, options?: Record<string, any>);
  Compile(): Story;
}
export class InkList {
  constructor(origin?: any);
}
export function createStory(inkOrJson: string | Record<string, any>): Story;
