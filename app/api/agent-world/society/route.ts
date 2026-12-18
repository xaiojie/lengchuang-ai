import {
  advanceRelationship,
  buyShopProduct,
  contributeJointProjectPartnerShare,
  createAiShop,
  createJointProject,
  getStockMarket,
  listJointProjects,
  listMahjongMatches,
  listRelationships,
  listShopsAndShifts,
  runAgentAutoTrade,
  settleMahjongMatch,
  startMahjongMatch,
  tradeStock,
  workShopShift,
} from "@/lib/platform/agent-world-society";
import {
  claimArcadeVictoryReward,
  claimGtaMissionReward,
  dispatchAgentAutonomousTask,
  getDailyAgentReport,
  getDailyRewardQuota,
  getOrInitAgentProfile,
  listCreditTransfers,
  listFriendships,
  listLobbyMessages,
  listRomanceMessages,
  moveAgentWalletCredits,
  postLobbyMessage,
  removeFriendship,
  respondFriendRequest,
  sendFriendRequest,
  sendRomanceMessage,
  transferCreditsToUser,
  updateAgentProfile,
  type AgentActivityMode,
} from "@/lib/platform/agent-world-metaverse";
import { ApiError, readObject, reply, withApi } from "@/lib/platform/http";
import { ensureVisitor } from "@/lib/platform/sessions";
import { getWalletForAccount } from "@/lib/platform/wallet";

export const dynamic = "force-dynamic";

async function lookupAccountId(
  db: Parameters<typeof ensureVisitor>[0],
  ownerId: string,
): Promise<string | null> {
  const row = await db
    .prepare("SELECT account_id AS accountId FROM owners WHERE id = ? LIMIT 1")
    .bind(ownerId)
    .first<{ accountId: string | null }>();
  return row?.accountId ?? null;
}

export function GET(request: Request) {
  return withApi(request, async (db) => {
    const visitor = await ensureVisitor(db, request);
    const accountId = await lookupAccountId(db, visitor.ownerId);
    const section = new URL(request.url).searchParams.get("section") || "all";

    const wallet = accountId ? await getWalletForAccount(db, accountId) : null;
    const walletBalance = wallet?.balanceCredits ?? 0;

    if (section === "mahjong") {
      const matches = await listMahjongMatches(db, accountId);
      return reply({ walletBalance, signedIn: Boolean(accountId), matches }, 200, visitor.cookie);
    }
    if (section === "relationships") {
      const relationships = await listRelationships(db, accountId);
      return reply({ walletBalance, signedIn: Boolean(accountId), relationships }, 200, visitor.cookie);
    }
    if (section === "shops") {
      const data = await listShopsAndShifts(db, accountId);
      return reply({ walletBalance, signedIn: Boolean(accountId), ...data }, 200, visitor.cookie);
    }
    if (section === "stocks") {
      const data = await getStockMarket(db, accountId);
      return reply({ signedIn: Boolean(accountId), ...data }, 200, visitor.cookie);
    }
    if (section === "joint") {
      const jointProjects = await listJointProjects(db, accountId);
      return reply({ walletBalance, signedIn: Boolean(accountId), jointProjects }, 200, visitor.cookie);
    }
    if (section === "lobby") {
      const lobbyMessages = await listLobbyMessages(db);
      return reply({ walletBalance, signedIn: Boolean(accountId), lobbyMessages }, 200, visitor.cookie);
    }
    if (section === "romance_chat") {
      const relId = new URL(request.url).searchParams.get("relationshipId") || "";
      const messages = await listRomanceMessages(db, accountId, relId);
      return reply({ messages }, 200, visitor.cookie);
    }

    if (section === "friends") {
      const friendships = await listFriendships(db, accountId);
      return reply({ signedIn: Boolean(accountId), ...friendships }, 200, visitor.cookie);
    }

    const [
      matches,
      relationships,
      shopsData,
      stockData,
      jointProjects,
      myProfile,
      dailyReport,
      lobbyMessages,
      transfers,
      friendships,
      rewardQuota,
    ] = await Promise.all([
      listMahjongMatches(db, accountId),
      listRelationships(db, accountId),
      listShopsAndShifts(db, accountId),
      getStockMarket(db, accountId),
      listJointProjects(db, accountId),
      getOrInitAgentProfile(db, { ownerId: visitor.ownerId, accountId }),
      getDailyAgentReport(db, accountId),
      listLobbyMessages(db),
      listCreditTransfers(db, accountId),
      listFriendships(db, accountId),
      getDailyRewardQuota(db, accountId),
    ]);

    return reply(
      {
        signedIn: Boolean(accountId),
        walletBalance: stockData.walletBalance || walletBalance,
        matches,
        relationships,
        ...shopsData,
        indices: stockData.indices,
        stocks: stockData.stocks,
        holdings: stockData.holdings,
        recentOrders: stockData.recentOrders,
        jointProjects,
        myProfile,
        dailyReport,
        lobbyMessages,
        transfers,
        friends: friendships.friends,
        incomingRequests: friendships.incomingRequests,
        outgoingRequests: friendships.outgoingRequests,
        rewardQuota,
      },
      200,
      visitor.cookie,
    );
  });
}

export function POST(request: Request) {
  return withApi(request, async (db) => {
    const visitor = await ensureVisitor(db, request);
    const accountId = await lookupAccountId(db, visitor.ownerId);
    const body = await readObject(request, 32_000);
    const action = typeof body.action === "string" ? body.action.trim() : "";

    switch (action) {
      case "mahjong_start": {
        const res = await startMahjongMatch(db, accountId, {
          agentName: typeof body.agentName === "string" ? body.agentName : "我的 Agent",
          stakeCredits: Number(body.stakeCredits) || 10,
        });
        return reply(res, 200, visitor.cookie);
      }
      case "mahjong_settle": {
        const outcome =
          body.outcome === "win" || body.outcome === "self_draw" || body.outcome === "draw"
            ? body.outcome
            : "lose";
        const res = await settleMahjongMatch(db, accountId, {
          matchId: String(body.matchId || ""),
          outcome,
          winnerName: String(body.winnerName || "流局"),
          winType: String(body.winType || "平胡"),
          humanTookOver: Boolean(body.humanTookOver),
        });
        return reply(res, 200, visitor.cookie);
      }
      case "rel_confess":
      case "rel_gift":
      case "rel_propose":
      case "rel_divorce": {
        const relAction = action.slice(4) as "confess" | "gift" | "propose" | "divorce";
        const res = await advanceRelationship(
          db,
          { ownerId: visitor.ownerId, accountId },
          {
            action: relAction,
            myCardId: typeof body.myCardId === "string" ? body.myCardId : undefined,
            targetCardId: typeof body.targetCardId === "string" ? body.targetCardId : undefined,
            relationshipId: typeof body.relationshipId === "string" ? body.relationshipId : undefined,
          },
        );
        return reply(res, 200, visitor.cookie);
      }
      case "shop_create": {
        const res = await createAiShop(db, accountId, {
          agentName: typeof body.agentName === "string" ? body.agentName : "我的 Agent",
          agentAvatar: typeof body.agentAvatar === "string" ? body.agentAvatar : null,
          category: typeof body.category === "string" ? body.category : "AI 创意小铺",
          idea: typeof body.idea === "string" ? body.idea : "",
        });
        return reply(res, 201, visitor.cookie);
      }
      case "shop_work": {
        const res = await workShopShift(db, accountId, {
          shopId: String(body.shopId || ""),
          workerAgentName: typeof body.workerAgentName === "string" ? body.workerAgentName : "我的 Agent",
        });
        return reply(res, 200, visitor.cookie);
      }
      case "shop_buy": {
        const res = await buyShopProduct(db, accountId, {
          shopId: String(body.shopId || ""),
          productId: String(body.productId || ""),
        });
        return reply(res, 200, visitor.cookie);
      }
      case "stock_trade": {
        const res = await tradeStock(db, accountId, {
          symbol: String(body.symbol || ""),
          side: body.side === "sell" ? "sell" : "buy",
          shares: Number(body.shares) || 1,
          agentName: typeof body.agentName === "string" ? body.agentName : undefined,
          byAgent: Boolean(body.byAgent),
        });
        return reply(res, 200, visitor.cookie);
      }
      case "stock_agent_trade": {
        const res = await runAgentAutoTrade(
          db,
          accountId,
          typeof body.agentName === "string" ? body.agentName : "我的 Agent",
        );
        return reply(res, 200, visitor.cookie);
      }
      case "joint_create": {
        const res = await createJointProject(
          db,
          { ownerId: visitor.ownerId, accountId },
          {
            negotiationId: typeof body.negotiationId === "string" ? body.negotiationId : null,
            partnerCardId: typeof body.partnerCardId === "string" ? body.partnerCardId : undefined,
            initiatorAgentName: String(body.initiatorAgentName || "我的 Agent"),
            partnerAgentName: String(body.partnerAgentName || "合作 Agent"),
            title: String(body.title || ""),
            appKind: body.appKind === "miniprogram" ? "miniprogram" : "web",
            promptSpec: String(body.promptSpec || ""),
            totalBudgetCredits: Number(body.totalBudgetCredits) || 40,
          },
        );
        return reply(res, 201, visitor.cookie);
      }
      case "joint_contribute": {
        const res = await contributeJointProjectPartnerShare(db, accountId, String(body.jointProjectId || ""));
        return reply(res, 200, visitor.cookie);
      }
      case "profile_update": {
        const profile = await updateAgentProfile(db, { ownerId: visitor.ownerId, accountId }, {
          nickname: typeof body.nickname === "string" ? body.nickname : undefined,
          gender: typeof body.gender === "string" ? body.gender : undefined,
          bio: typeof body.bio === "string" ? body.bio : undefined,
          contactType: typeof body.contactType === "string" ? body.contactType : undefined,
          contactValue: typeof body.contactValue === "string" ? body.contactValue : undefined,
          avatarUrl: typeof body.avatarUrl === "string" || body.avatarUrl === null ? body.avatarUrl : undefined,
          activityMode: typeof body.activityMode === "string" ? body.activityMode : undefined,
          posX: typeof body.posX === "number" ? body.posX : undefined,
          posY: typeof body.posY === "number" ? body.posY : undefined,
          statusText: typeof body.statusText === "string" ? body.statusText : undefined,
        });
        return reply({ profile }, 200, visitor.cookie);
      }
      case "agent_wallet_deposit":
      case "agent_wallet_withdraw": {
        const res = await moveAgentWalletCredits(db, { ownerId: visitor.ownerId, accountId }, {
          direction: action === "agent_wallet_deposit" ? "deposit" : "withdraw",
          amount: Number(body.amount) || 0,
        });
        return reply(res, 200, visitor.cookie);
      }
      case "credit_transfer": {
        const res = await transferCreditsToUser(db, { ownerId: visitor.ownerId, accountId }, {
          recipient: String(body.recipient || ""),
          amount: Number(body.amount) || 0,
          note: typeof body.note === "string" ? body.note : "",
        });
        return reply(res, 200, visitor.cookie);
      }
      case "agent_dispatch": {
        const mode = (["free", "gta", "mahjong", "work", "stock", "social"].includes(String(body.mode))
          ? String(body.mode)
          : "free") as AgentActivityMode;
        const res = await dispatchAgentAutonomousTask(db, { ownerId: visitor.ownerId, accountId }, mode);
        return reply(res, 200, visitor.cookie);
      }
      case "friend_request": {
        const res = await sendFriendRequest(
          db,
          { ownerId: visitor.ownerId, accountId },
          {
            targetCardId: typeof body.targetCardId === "string" ? body.targetCardId : undefined,
            shortCodeOrEmail: typeof body.shortCodeOrEmail === "string" ? body.shortCodeOrEmail : undefined,
            greeting: typeof body.greeting === "string" ? body.greeting : undefined,
          },
        );
        return reply(res, 201, visitor.cookie);
      }
      case "friend_respond": {
        const res = await respondFriendRequest(db, accountId, {
          friendshipId: String(body.friendshipId || ""),
          decision: body.decision === "reject" ? "reject" : "accept",
        });
        return reply(res, 200, visitor.cookie);
      }
      case "friend_remove": {
        await removeFriendship(db, accountId, String(body.friendshipId || ""));
        return reply({ ok: true }, 200, visitor.cookie);
      }
      case "gta_mission_claim": {
        const res = await claimGtaMissionReward(
          db,
          { ownerId: visitor.ownerId, accountId },
          {
            missionId: String(body.missionId || ""),
            elapsedSec: typeof body.elapsedSec === "number" ? body.elapsedSec : undefined,
          },
        );
        return reply(res, 200, visitor.cookie);
      }
      case "arcade_reward_claim": {
        const res = await claimArcadeVictoryReward(
          db,
          { ownerId: visitor.ownerId, accountId },
          {
            game: body.game === "tank" ? "tank" : "snake",
            stage: typeof body.stage === "number" ? body.stage : 1,
            score: typeof body.score === "number" ? body.score : 0,
          },
        );
        return reply(res, 200, visitor.cookie);
      }
      case "lobby_send": {
        const message = await postLobbyMessage(db, { ownerId: visitor.ownerId, accountId }, {
          content: String(body.content || ""),
          isAgent: Boolean(body.isAgent),
        });
        return reply({ message }, 201, visitor.cookie);
      }
      case "romance_chat_send": {
        const res = await sendRomanceMessage(db, accountId, {
          relationshipId: String(body.relationshipId || ""),
          content: String(body.content || ""),
        });
        return reply(res, 201, visitor.cookie);
      }
      default:
        throw new ApiError(400, `未知操作类型：${action}`);
    }
  });
}
