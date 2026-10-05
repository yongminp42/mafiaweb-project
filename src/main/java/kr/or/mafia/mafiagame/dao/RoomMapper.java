package kr.or.mafia.mafiagame.dao;

import java.util.List;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import kr.or.mafia.mafiagame.domain.Room;
import kr.or.mafia.mafiagame.dto.RoomSummary;

@Mapper
public interface RoomMapper {
    List<RoomSummary> findAll();

    RoomSummary findById(@Param("roomId") long roomId);

    String findPasswordHash(@Param("roomId") long roomId);

    List<String> findMemberNames(@Param("roomId") long roomId);

    int insert(Room room);

    int insertMember(@Param("roomId") long roomId, @Param("userId") long userId);

    int updateHostUserId(@Param("roomId") long roomId, @Param("hostUserId") long hostUserId);

    int updateSettings(
            @Param("roomId") long roomId,
            @Param("hostUserId") long hostUserId,
            @Param("maxPlayers") int maxPlayers,
            @Param("roomPassword") String roomPassword);

    int updateStatus(@Param("roomId") long roomId, @Param("status") String status);

    int resetStatusToWaiting(@Param("roomId") long roomId);

    int resetInterruptedGamesToWaiting();

    int deleteMembersByRoomId(@Param("roomId") long roomId);

    int deleteById(@Param("roomId") long roomId);
}
