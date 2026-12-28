import type { WebSocket } from 'ws';
import type { ConnectedDevice, DevicePlatform } from '../src/types/assistant.ts';

interface RoomDeviceEntry {
  device: ConnectedDevice;
  ws: WebSocket;
}

class DeviceHub {
  private rooms = new Map<string, Map<string, RoomDeviceEntry>>();

  register(roomId: string, device: ConnectedDevice, ws: WebSocket) {
    if (!this.rooms.has(roomId)) {
      this.rooms.set(roomId, new Map());
    }
    const room = this.rooms.get(roomId)!;
    room.set(device.id, {
      device: {
        ...device,
        controlPermission: device.controlPermission || 'full',
        status: 'online',
        lastSeen: new Date().toISOString(),
      },
      ws,
    });
    this.broadcastRoomState(roomId);
  }

  unregister(roomId: string, deviceId: string) {
    const room = this.rooms.get(roomId);
    if (!room) return;
    room.delete(deviceId);
    if (room.size === 0) {
      this.rooms.delete(roomId);
    } else {
      this.broadcastRoomState(roomId);
    }
  }

  updateDevice(roomId: string, deviceId: string, patch: Partial<ConnectedDevice>) {
    const room = this.rooms.get(roomId);
    const entry = room?.get(deviceId);
    if (!entry) return;
    entry.device = { ...entry.device, ...patch, lastSeen: new Date().toISOString() };
    this.broadcastRoomState(roomId);
  }

  getDevices(roomId: string): ConnectedDevice[] {
    const room = this.rooms.get(roomId);
    if (!room) return [];
    return Array.from(room.values()).map((entry) => entry.device);
  }

  broadcastRoomState(roomId: string) {
    const room = this.rooms.get(roomId);
    if (!room) return;
    const devices = this.getDevices(roomId);
    const payload = JSON.stringify({ type: 'devices:sync', devices });
    for (const entry of room.values()) {
      if (entry.ws.readyState === 1) {
        entry.ws.send(payload);
      }
    }
  }

  dispatchCommand(
    roomId: string,
    targetPlatform: DevicePlatform | 'all',
    action: string,
    parameter: string,
    sourcePersona: string
  ): { deliveredTo: string[]; summary: string } {
    const room = this.rooms.get(roomId);
    const deliveredTo: string[] = [];

    if (room) {
      for (const entry of room.values()) {
        if (targetPlatform === 'all' || entry.device.platform === targetPlatform) {
          if (entry.device.controlPermission === 'locked') {
            continue;
          }
          if (entry.ws.readyState === 1) {
            entry.ws.send(
              JSON.stringify({
                type: 'device:command',
                command: {
                  id: `cmd_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                  targetPlatform,
                  action,
                  parameter,
                  sourcePersona,
                  timestamp: new Date().toISOString(),
                },
              })
            );
            deliveredTo.push(`${entry.device.name} (${entry.device.platform})`);
          }
        }
      }
    }

    const summary =
      deliveredTo.length > 0
        ? `Dispatched "${action}" (${parameter || 'default'}) to ${deliveredTo.join(', ')}.`
        : `Queued "${action}" (${parameter || 'default'}) for ${targetPlatform} node. Connect an unlocked device in room ${roomId} or download the bridge script to execute natively.`;

    return { deliveredTo, summary };
  }
}

export const deviceHub = new DeviceHub();
