import {
  OnGatewayConnection,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import {
  ConnectionReadyEventPayload,
  RealtimeEventName,
} from '@fun-code/contracts';
import type { Server, Socket } from 'socket.io';

@WebSocketGateway({
  cors: {
    origin: '*',
  },
})
export class RealtimeGateway implements OnGatewayConnection {
  @WebSocketServer()
  public server?: Server;

  handleConnection(client: Socket): void {
    const payload: ConnectionReadyEventPayload = {
      socketId: client.id,
      connectedAt: new Date().toISOString(),
    };
    client.emit(RealtimeEventName.CONNECTION_READY, payload);
  }
}
