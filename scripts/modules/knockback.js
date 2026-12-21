import { world, system } from '@minecraft/server';

const CONFIG = {
    // --- Hive 基礎擊退參數 (已調高避免感覺黏地) ---
    baseHorizontal: 0.37,       // 原本 1/4.25 ≈ 0.235 太小
    baseVertical: 0.33,         // 原本 0.33 偏重
    kbEnchantBonus: 0.22,       // 每級 Knockback 附魔額外增加的水平推力

    // --- Flick Knockback Displacement 參數 ---
    enableFlickDisplacement: true,
    lookbackTicks: 3,           // 縮短視窗避免抓到反方向的舊轉頭
    minFlickAngle: 28,          // 觸發位移的最小甩動角度 (度)
    flickWeight: 0.9,           // 角度偏移權重
    maxAppliedAngle: 75,        // 最大偏移角度上限
    displacementBoost: 1.35,    // 觸發甩動時的額外水平推力倍率 (讓偏移更明顯)
    invertDirection: false,     // 若測試時還是左右相反，改為 true

    debugActionbar: true        // 測完可改 false
};

const yawHistoryMap = new Map();

function getAngleDiff(currentYaw, targetYaw) {
    let diff = targetYaw - currentYaw;
    while (diff > 180) diff -= 360;
    while (diff < -180) diff += 360;
    return diff;
}

function rotateVectorXZ(vec, angleDeg) {
    const rad = angleDeg * (Math.PI / 180);
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    return {
        x: vec.x * cos - vec.z * sin,
        z: vec.x * sin + vec.z * cos
    };
}

function getKnockbackLevel(attacker) {
    try {
        const equippable = attacker.getComponent("minecraft:equippable");
        const mainhand = equippable?.getEquipment("Mainhand");
        const enchantable = mainhand?.getComponent("minecraft:enchantable");
        const kbEnchant = enchantable?.getEnchantment("knockback");
        return kbEnchant ? kbEnchant.level : 0;
    } catch {
        return 0;
    }
}

export function registerKnockbackSystem() {
    system.runInterval(() => {
        for (const player of world.getAllPlayers()) {
            const yaw = player.getRotation().y;
            let history = yawHistoryMap.get(player.id);
            if (!history) {
                history = [];
                yawHistoryMap.set(player.id, history);
            }
            history.push(yaw);
            if (history.length > CONFIG.lookbackTicks + 1) {
                history.shift();
            }
        }
    }, 1);

    world.afterEvents.playerLeave.subscribe((event) => {
        yawHistoryMap.delete(event.playerId);
    });

    world.afterEvents.entityHurt.subscribe((event) => {
        const victim = event.hurtEntity;
        const attacker = event.damageSource.damagingEntity;

        if (!victim || !victim.isValid) return;
        if (!attacker || !attacker.isValid) return;

        const hitloc = attacker.location;
        const beinghitloc = victim.location;

        const dx = beinghitloc.x - hitloc.x;
        const dz = beinghitloc.z - hitloc.z;
        const magnitude = Math.sqrt(dx * dx + dz * dz);
        let newdir = magnitude > 0.0001
            ? { x: dx / magnitude, z: dz / magnitude }
            : { x: 0, z: 0 };

        let horizontalForce = CONFIG.baseHorizontal + (getKnockbackLevel(attacker) * CONFIG.kbEnchantBonus);
        let appliedAngle = 0;
        let maxDiff = 0;

        if (CONFIG.enableFlickDisplacement && attacker.typeId === "minecraft:player") {
            const history = yawHistoryMap.get(attacker.id);
            if (history && history.length > 0) {
                const currentYaw = attacker.getRotation().y;
                const startIdx = Math.max(0, history.length - CONFIG.lookbackTicks);
                for (let i = startIdx; i < history.length; i++) {
                    const diff = getAngleDiff(currentYaw, history[i]);
                    if (Math.abs(diff) > Math.abs(maxDiff)) {
                        maxDiff = diff;
                    }
                }

                if (Math.abs(maxDiff) >= CONFIG.minFlickAngle) {
                    appliedAngle = Math.max(
                        -CONFIG.maxAppliedAngle,
                        Math.min(CONFIG.maxAppliedAngle, maxDiff * CONFIG.flickWeight)
                    );
                    if (CONFIG.invertDirection) appliedAngle = -appliedAngle;
                    newdir = rotateVectorXZ(newdir, appliedAngle);
                    horizontalForce *= CONFIG.displacementBoost;
                }
            }

            if (CONFIG.debugActionbar) {
                attacker.onScreenDisplay.setActionBar(
                    `§eFlick: §f${maxDiff.toFixed(1)}° §7| §aApplied: §f${appliedAngle.toFixed(1)}° §7| §bForce: §f${horizontalForce.toFixed(2)}`
                );
            }
        }

        system.run(() => {
            if (!victim || !victim.isValid) return;
            victim.clearVelocity();
            victim.applyImpulse({
                x: newdir.x * horizontalForce,
                y: CONFIG.baseVertical,
                z: newdir.z * horizontalForce
            });
        });
    });
}