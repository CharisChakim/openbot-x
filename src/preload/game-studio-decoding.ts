import {
  isGameEngineStatus,
  isSaveGameAppResult,
  isStudioHistoryResult,
  isStudioShareResult,
} from "@openbot/contracts/game-studio";
import { guardedDecoder } from "@openbot/contracts/ipc-decoding";
import { isProjectWorkResult } from "@openbot/contracts/project-work";
import { isBoolean } from "@openbot/contracts/runtime-values";

export const decodeProjectWorkFromMain = guardedDecoder(isProjectWorkResult, "project response");
export const decodeStudioHistory = guardedDecoder(isStudioHistoryResult, "App Studio history response");
export const decodeStudioShare = guardedDecoder(isStudioShareResult, "App Studio share response");
export const decodeGameEngineStatus = guardedDecoder(isGameEngineStatus, "game engine status");
export const decodeGameFullScreen = guardedDecoder(isBoolean, "game window state");
export const decodeSaveGameApp = guardedDecoder(isSaveGameAppResult, "App Studio app response");
