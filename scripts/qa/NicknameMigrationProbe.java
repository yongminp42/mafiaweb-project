import java.nio.file.*;
import java.sql.*;
import java.util.*;
import org.flywaydb.core.Flyway;

/** Explicit opt-in disposable MariaDB probe. Never accepts the application database. */
public class NicknameMigrationProbe {
    static Connection db;
    static String url;
    static Path out;
    static void check(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }
    static void sql(String statement) throws SQLException {
        try (Statement s = db.createStatement()) { s.execute(statement); }
    }
    static long scalar(String query) throws SQLException {
        try (Statement s = db.createStatement(); ResultSet r = s.executeQuery(query)) { r.next(); return r.getLong(1); }
    }
    static Flyway flyway(Path location) {
        return Flyway.configure().dataSource(url, "root", "").locations("filesystem:" + location)
            .baselineOnMigrate(true).baselineVersion("0").cleanDisabled(true).load();
    }
    public static void main(String[] args) throws Exception {
        url = System.getenv("QA_DISPOSABLE_DB_URL");
        if (url == null || !url.matches("jdbc:mariadb://127\\.0\\.0\\.1:[0-9]+/qa_nickname_[a-z0-9_]+")
            || url.contains(":23306/")) throw new IllegalArgumentException("Dedicated loopback disposable URL required; live endpoint refused.");
        out = Path.of(System.getenv("QA_MIGRATION_PROBE_OUTPUT")).toAbsolutePath();
        Files.createDirectories(out);
        Path original = Path.of("src/main/resources/db/migration").toAbsolutePath();
        Path staged = out.resolve("staged-migrations");
        Files.createDirectory(staged);
        Files.copy(original.resolve("V1__create_game_completion.sql"), staged.resolve("V1__create_game_completion.sql"));
        Files.copy(original.resolve("V2__unique_user_name.sql"), staged.resolve("V2__unique_user_name.sql"));
        String schema = url.substring(url.lastIndexOf('/') + 1);
        String serverUrl = url.substring(0, url.lastIndexOf('/') + 1);
        try (Connection admin = DriverManager.getConnection(serverUrl, "root", ""); Statement s = admin.createStatement()) {
            s.execute("CREATE DATABASE `" + schema + "` CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci");
        }
        try (Connection connection = DriverManager.getConnection(url, "root", "")) {
            db = connection;
            sql("CREATE TABLE `user` (user_id BIGINT PRIMARY KEY, user_name VARCHAR(30) NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci");
            sql("INSERT INTO `user`(user_id,user_name) VALUES (101,'synthetic-one'),(102,'synthetic-one'),(201,'SyntheticTwo'),(202,'synthetictwo ')");
            check(scalar("SELECT COUNT(*) FROM (SELECT user_name FROM `user` GROUP BY user_name HAVING COUNT(*)>1) d") == 2, "Synthetic collation grouping");
            boolean failed = false;
            try { flyway(staged).migrate(); } catch (RuntimeException expected) { failed = true; }
            check(failed, "V2 must fail against duplicates");
            check(scalar("SELECT COUNT(*) FROM flyway_schema_history WHERE version='2' AND success=0") == 1, "Failed V2 history");
            check(scalar("SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='user' AND INDEX_NAME='uk_user_user_name'") == 0, "No partial unique index");
            check(scalar("SELECT COUNT(*) FROM `user`") == 4, "Failed migration preserves accounts");

            // Read-only diagnostics on real MariaDB, with synthetic data and SELECT-only credentials.
            String secret = UUID.randomUUID().toString().replace("-", "");
            sql("CREATE USER 'qa_readonly'@'127.0.0.1' IDENTIFIED BY '" + secret + "'");
            sql("GRANT SELECT ON `" + schema + "`.* TO 'qa_readonly'@'127.0.0.1'");
            long inspectedUsers;
            long duplicateGroups;
            String quotedUserTable = String.valueOf((char) 96) + "user" + (char) 96;
            try (Connection readOnly = DriverManager.getConnection(url, "qa_readonly", secret)) {
                inspectedUsers = readOnlyScalar(readOnly, "SELECT COUNT(*) FROM " + quotedUserTable);
                duplicateGroups = readOnlyScalar(readOnly,
                    "SELECT COUNT(*) FROM (SELECT 1 FROM " + quotedUserTable + " GROUP BY user_name HAVING COUNT(*)>1) d");
            }
            check(inspectedUsers == 4 && duplicateGroups == 2, "SELECT-only diagnostic returned aggregate metadata");
            String inspection = String.format(Locale.ROOT,
                "{\"status\":\"READ_ONLY_COMPLETE\",\"mutationsExecuted\":false,\"nicknamePlaintextSelected\":false,\"syntheticUserCount\":%d,\"duplicateGroups\":%d}%n",
                inspectedUsers, duplicateGroups);
            Files.writeString(out.resolve("synthetic-inspection.json"), inspection);
            check(!inspection.contains("synthetic-one") && !inspection.contains("SyntheticTwo"),
                "No nickname plaintext in diagnostic");

            // This V3 is staged only inside disposable evidence, never in application migrations.
            Files.writeString(staged.resolve("V3__recovery_marker.sql"), "CREATE TABLE synthetic_recovery_marker (id INT PRIMARY KEY);\n");
            failed = false;
            try { flyway(staged).migrate(); } catch (RuntimeException expected) { failed = true; }
            check(failed, "V3 cannot bypass failed V2");
            check(scalar("SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='synthetic_recovery_marker'") == 0, "V3 not applied");

            // Synthetic policy only: keep 101/201, rename 102/202. No live data or policy inferred.
            sql("UPDATE `user` SET user_name='rename-102' WHERE user_id=102");
            sql("UPDATE `user` SET user_name='rename-202' WHERE user_id=202");
            failed = false;
            try { flyway(staged).migrate(); } catch (RuntimeException expected) { failed = true; }
            check(failed, "Data cleanup alone does not erase failed history");
            // Do not execute Flyway repair, even in this probe. Failed-history handling remains unverified.
            // Verify unchanged V2 against a second fresh synthetic schema after approved-style renames.
            String cleanSchema = schema + "_clean";
            sql("CREATE DATABASE `" + cleanSchema + "` CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci");
            sql("CREATE TABLE `" + cleanSchema + "`.`user` LIKE `user`");
            sql("INSERT INTO `" + cleanSchema + "`.`user` SELECT * FROM `user`");
            url = serverUrl + cleanSchema;
            flyway(staged).migrate();
            flyway(staged).validate();
            sql("USE `" + cleanSchema + "`");
            check(scalar("SELECT COUNT(*) FROM flyway_schema_history WHERE version='2' AND success=1") == 1, "Original V2 applied after synthetic recovery");
            check(scalar("SELECT COUNT(*) FROM flyway_schema_history WHERE version='3' AND success=1") == 1, "New version applies only after V2 resolved");
            check(scalar("SELECT COUNT(*) FROM `user`") == 4, "Recovery retains all accounts");
            boolean duplicateRejected = false;
            try { sql("INSERT INTO `user` VALUES(999,'SYNTHETIC-ONE ',CURRENT_TIMESTAMP)"); }
            catch (SQLException expected) { duplicateRejected = expected.getErrorCode() == 1062; }
            check(duplicateRejected, "Unique index protects case/space-equivalent names");
            sql("UPDATE `user` SET user_name='rename-102' WHERE user_id=102");
            check(scalar("SELECT COUNT(*) FROM `user`") == 4, "Idempotent synthetic rename");
            Files.writeString(out.resolve("probe-result.json"), "{\"status\":\"PASS\",\"engine\":\"MariaDB 11.4.11 disposable\",\"liveMariaDbVersionTested\":false,\"duplicateGroups\":2,\"readonlyDiagnostic\":true,\"failedV2BlocksV3\":true,\"cleanupAloneStillBlocked\":true,\"cleanHistoryAndOriginalV2\":true,\"flywayRepairExecuted\":false,\"failedHistoryRecoveryVerified\":false,\"uniqueRejects1062\":true,\"retainedUsers\":4,\"liveMutations\":false}\n");
            System.out.println("Disposable MariaDB migration/diagnostic probe: PASS (live unchanged)");
        }
    }

    static long readOnlyScalar(Connection connection, String query) throws SQLException {
        try (Statement statement = connection.createStatement()) {
            statement.execute("START TRANSACTION READ ONLY");
            long value;
            try (ResultSet result = statement.executeQuery(query)) {
                if (!result.next()) throw new SQLException("Read-only aggregate returned no row.");
                value = result.getLong(1);
            }
            statement.execute("COMMIT");
            return value;
        }
    }
}
