import type { NetClient, NetHandlers } from './types';

export type * from './types';

/** 占位实现：永远连不上。正式实现在 src/net 里重写。 */
export function createNetClient(handlers: NetHandlers): NetClient {
  return {
    status: 'closed',
    selfId: '',
    async connect(): Promise<void> {
      handlers.onStatus('closed', '联机功能未启用');
    },
    listRooms(): void {},
    createRoom(): void {},
    joinRoom(): void {},
    leaveRoom(): void {},
    setProfile(): void {},
    setReady(): void {},
    startRace(): void {},
    sendPose(): void {},
    sendEvent(): void {},
    dispose(): void {},
  };
}
