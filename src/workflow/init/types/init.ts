import type { ChatGptModel } from "@kerpetensh/harness-kit/ai-sdk";
import type { ModelConfig } from "../../../capability/config/types/config.ts";

export type InitProvider = ModelConfig["provider"];

export interface ProviderChoice {
  readonly provider: InitProvider;
  readonly label: string;
}

export interface InitModel {
  readonly provider: InitProvider;
  readonly model: string;
}

export interface InitAnswers {
  readonly reviewer: InitModel;
  readonly judge: InitModel;
  readonly language: string;
}

export type Parsed<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string };

export type PlanModelList =
  | { readonly ok: true; readonly models: readonly ChatGptModel[] }
  | { readonly ok: false; readonly reason: string };
