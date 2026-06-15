const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const cors = require("cors");

const app = express();

app.use(cors());

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: "*"
  }
});

io.on("connection", (socket) => {

  console.log("User Connected:", socket.id);

  socket.on("join-room", (roomId) => {

    socket.join(roomId);

    console.log(`Joined room ${roomId}`);

    socket.to(roomId).emit("user-joined");
  });

  socket.on("offer", ({ roomId, offer }) => {

    socket.to(roomId).emit("offer", offer);
  });

  socket.on("answer", ({ roomId, answer }) => {

    socket.to(roomId).emit("answer", answer);
  });

  socket.on("candidate", ({ roomId, candidate }) => {

    socket.to(roomId).emit("candidate", candidate);
  });

socket.on("disconnect", () => {
  console.log("User Disconnected");

  socket.broadcast.emit(
    "user-disconnected"
  );
}

);
});

server.listen(5000, () => {

  console.log("Server running on port 5000");
});