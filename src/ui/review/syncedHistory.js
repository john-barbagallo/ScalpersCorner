// Whether cloud sync is set up for the trading history on screen (a cloud-sync link exists on this device): true, 'archived' (a
// history that is no longer the current one: it has a cloud copy and syncs no more) or false. Every sentence that says where that
// history is kept reads it, so none claims "device only" for one with a copy (audit SC-019). None says that the copy is up to date
// either: sync may be paused or stopped. That is said by the sync chip and the panel alone (CloudSyncHost, CloudHistoryPanel).
import { createContext, useContext } from 'react'

export const SyncedHistory = createContext(false)
export const useSyncedHistory = () => useContext(SyncedHistory)
