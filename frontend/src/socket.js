import { io } from "socket.io-client";

const socket = io(
  "https://YOUR_RENDER_URL.onrender.com"
);
export default socket;