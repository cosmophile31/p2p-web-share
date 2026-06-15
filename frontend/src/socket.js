import { io } from "socket.io-client";

const socket = io(
  "https://p2p-web-share-wulf.onrender.com"
);
export default socket;