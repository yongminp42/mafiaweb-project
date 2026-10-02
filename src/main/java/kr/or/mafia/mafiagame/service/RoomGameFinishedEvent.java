package kr.or.mafia.mafiagame.service;

/** Published after the game result has been sent to room participants. */
public record RoomGameFinishedEvent(long roomId) {
}
