package kr.or.mafia.mafiagame.service;

import java.time.Duration;

/** Makes room departure and host handoff decisions from a lock-protected state snapshot. */
final class RoomPresenceLifecyclePolicy {
    private RoomPresenceLifecyclePolicy() {
    }

    static SessionRemovalPlan planSessionRemoval(
            String roomStatus,
            boolean participantLosesLastSession,
            boolean participantIsCurrentHost,
            boolean anotherParticipantExists,
            Long activeSuccessorUserId,
            Duration hostTransferGracePeriod) {
        boolean retainsParticipantForReconnect = participantLosesLastSession
                && "PLAYING".equals(roomStatus);
        boolean hostLeaves = participantLosesLastSession
                && participantIsCurrentHost
                && anotherParticipantExists;
        boolean defersHostTransfer = hostLeaves
                && "WAITING".equals(roomStatus)
                && !hostTransferGracePeriod.isZero();
        Long immediateSuccessor = hostLeaves && !defersHostTransfer
                ? activeSuccessorUserId
                : null;
        return new SessionRemovalPlan(
                retainsParticipantForReconnect,
                defersHostTransfer,
                immediateSuccessor);
    }

    static boolean shouldCompleteHostTransfer(
            boolean departingUserIsCurrentHost,
            boolean roomIsWaiting,
            boolean hostReconnected,
            Long activeSuccessorUserId) {
        return departingUserIsCurrentHost
                && roomIsWaiting
                && !hostReconnected
                && activeSuccessorUserId != null;
    }

    static DepartureRemovalPlan planScheduledDeparture(
            boolean disconnectedParticipantExists,
            boolean departingUserIsCurrentHost,
            Long activeSuccessorUserId) {
        return new DepartureRemovalPlan(
                disconnectedParticipantExists,
                departingUserIsCurrentHost ? activeSuccessorUserId : null);
    }

    record SessionRemovalPlan(
            boolean retainParticipantForReconnect,
            boolean deferHostTransfer,
            Long immediateSuccessorUserId) {
    }

    record DepartureRemovalPlan(
            boolean removeParticipant,
            Long successorHostUserId) {
    }
}
