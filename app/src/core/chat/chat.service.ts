import { defineService } from '../defineService';
import { setChatRuntime } from './bus';

/** Home chat (DECISIONS §24): gives the chat commands the bus they orchestrate. */
export default defineService({
  id: 'chat',
  order: 5,
  start({ rt }) {
    setChatRuntime({ bus: rt.bus, db: rt.db, events: rt.events });
    return () => setChatRuntime(null);
  },
});
