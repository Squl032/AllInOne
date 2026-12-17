import { world, system } from '@minecraft/server';

const CONFIG = {
    enableFlickDisplacement: true,
    // 模擬伺服器延遲：往前抓幾 tick 的視角 (1 tick = 50ms，建議 3~5 tick)
    desyncTicksAgo: 4,
    // 觸發位移的最小甩動角度 (度)，避免平常直直打也亂飛
    minFlickAngle: 18,
    // 甩動角度的轉化權重 (0.0 ~ 1.0，越大偏得越明顯)
    // 例如 0.75 會非常接近影片中往側面飛的效果
    flickWeight: 0.75,
    // 記錄最多幾 tick 的歷史資料
    maxHistory: 10
};

// 儲存每個玩家最近幾 tick 的水平視角 (Yaw)
const yawHistoryMap = new Map();

/**
 * 計算兩個角度之間的最短有號差值 (-180 ~ 180)
 * 正值/負值代表左甩或右甩
 */
function getAngleDiff(currentYaw, pastYaw) {
    let diff = pastYaw - currentYaw;
    while (diff > 180) diff -= 360;
    while (diff < -180) diff += 360;
    return diff;
}

/**
 * 將 2D 向量旋轉指定弧度
 */
function rotateVectorXZ(vec, angleDeg) {
    const rad = angleDeg * (Math.PI / 180);
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    return {
        x: vec.x * cos - vec.z * sin,
        z: vec.x * sin + vec.z * cos
    };
}

export function registerKnockbackSystem() {
    // 1. 每 1 tick 記錄所有玩家的水平視角 (Yaw)，用來模擬 Desync
    system.runInterval(() => {
        for (const player of world.getAllPlayers()) {
            const yaw = player.getRotation().y;
            let history = yawHistoryMap.get(player.id);
            if (!history) {
                history = [];
                yawHistoryMap.set(player.id, history);
            }
            history.push(yaw);
            if (history.length > CONFIG.maxHistory) {
                history.shift();
            }
        }
    }, 1);

    // 清理離線玩家資料
    world.afterEvents.playerLeave.subscribe((event) => {
        yawHistoryMap.delete(event.playerId);
    });

    // 2. 擊退系統主邏輯
    world.afterEvents.entityHurt.subscribe((event) => {
        const victim = event.hurtEntity;
        const damageSource = event.damageSource;
        const attacker = damageSource.damagingEntity;

        system.run(() => {
            if (!victim || !victim.isValid) return;
            if (!attacker || !attacker.isValid) return;

            const hitloc = attacker.location;
            const beinghitloc = victim.location;

            const direction = {
                x: beinghitloc.x - hitloc.x,
                y: beinghitloc.y - hitloc.y,
                z: beinghitloc.z - hitloc.z
            };
            const magnitude = Math.sqrt(direction.x * direction.x + direction.z * direction.z);
            let newdir = magnitude > 0.0001
                ? { x: direction.x / magnitude, z: direction.z / magnitude }
                : { x: 0, z: 0 };

            // ==========================================
            // 模擬影片中的 Flick Knockback Displacement
            // ==========================================
            if (CONFIG.enableFlickDisplacement && attacker.typeId === "minecraft:player") {
                const history = yawHistoryMap.get(attacker.id);
                if (history && history.length > CONFIG.desyncTicksAgo) {
                    const currentYaw = attacker.getRotation().y;
                    // 抓取數 tick 前 (模擬 server desync) 的視角
                    const pastYaw = history[history.length - 1 - CONFIG.desyncTicksAgo];
                    
                    // 計算甩動角度差
                    const angleDiff = getAngleDiff(currentYaw, pastYaw);

                    // 如果甩動幅度夠大，就把擊退方向往剛剛甩的方向旋轉
                    if (Math.abs(angleDiff) >= CONFIG.minFlickAngle) {
                        const appliedAngle = Math.max(-75, Math.min(75, angleDiff * CONFIG.flickWeight));
                        newdir = rotateVectorXZ(newdir, appliedAngle);
                    }
                }
            }

            // ==========================================
            // 原本的 The Hive Combo 擊退數值與寫法 (完全保留)
            // ==========================================
            victim.clearVelocity();
            victim.applyImpulse({ x: newdir.x / 4.05, y: 0.3, z: newdir.z / 4.05 });
        });
    });
}