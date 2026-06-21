/** Compile-time assertions that every invoke route has matching argument and result types. */

import { IpcInvoke } from './ipcRoutes';
import type { IpcInvokeArgs, IpcInvokeResult } from './ipcContracts';

type AssertNever<T extends never> = T;

type InvokeRoute = typeof IpcInvoke[keyof typeof IpcInvoke];

type MissingInvokeArgs = Exclude<InvokeRoute, keyof IpcInvokeArgs>;
type MissingInvokeResults = Exclude<InvokeRoute, keyof IpcInvokeResult>;
type ArgsWithoutRoute = Exclude<keyof IpcInvokeArgs, InvokeRoute>;
type ResultsWithoutRoute = Exclude<keyof IpcInvokeResult, InvokeRoute>;

export type IpcInvokeArgsCoverRoutes = AssertNever<MissingInvokeArgs>;
export type IpcInvokeResultsCoverRoutes = AssertNever<MissingInvokeResults>;
export type IpcInvokeArgsMatchRoutes = AssertNever<ArgsWithoutRoute>;
export type IpcInvokeResultsMatchRoutes = AssertNever<ResultsWithoutRoute>;
