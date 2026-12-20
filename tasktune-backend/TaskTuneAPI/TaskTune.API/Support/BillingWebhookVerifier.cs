using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace TaskTune.API.Support;

public sealed record NormalizedBillingEvent(
    string Provider,
    string ExternalEventId,
    string EventType,
    string? SessionToken = null,
    string? ExternalSessionId = null,
    string? ExternalSubscriptionId = null,
    string? ExternalCustomerId = null,
    string? ExternalInvoiceId = null,
    string? ExternalPaymentIntentId = null,
    string? ExternalRefundId = null,
    int? AmountCents = null,
    int? RefundAmountCents = null,
    string? Currency = null,
    int? UntrustedSandboxCompanyId = null);

/// <summary>
/// Verifies incoming billing webhook signatures for TaskTune sandbox (HMAC-SHA256),
/// Stripe (<c>Stripe-Signature</c> <c>t=...,v1=...</c> with 300s replay protection),
/// and Paymob (<c>HMAC-SHA512</c> transaction query or subscription body signature),
/// and normalizes native gateway event payloads.
/// </summary>
public static class BillingWebhookVerifier
{
    public const int DefaultToleranceSeconds = 300;

    public static bool VerifySandboxSignature(string rawBody, string secret, string? providedHex)
    {
        if (string.IsNullOrWhiteSpace(rawBody) ||
            string.IsNullOrWhiteSpace(secret) ||
            string.IsNullOrWhiteSpace(providedHex))
            return false;

        var expected = HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), Encoding.UTF8.GetBytes(rawBody));
        try
        {
            var normalized = providedHex.Trim().Replace("sha256=", "", StringComparison.OrdinalIgnoreCase);
            var providedBytes = Convert.FromHexString(normalized);
            return CryptographicOperations.FixedTimeEquals(expected, providedBytes);
        }
        catch (FormatException)
        {
            return false;
        }
    }

    public static bool VerifyStripeSignature(
        string rawBody,
        string secret,
        string? stripeSignatureHeader,
        DateTimeOffset? utcNow = null,
        int toleranceSeconds = DefaultToleranceSeconds)
    {
        if (string.IsNullOrWhiteSpace(rawBody) ||
            string.IsNullOrWhiteSpace(secret) ||
            string.IsNullOrWhiteSpace(stripeSignatureHeader))
            return false;

        long? timestamp = null;
        var v1Signatures = new List<string>();

        foreach (var part in stripeSignatureHeader.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var kv = part.Split('=', 2);
            if (kv.Length != 2) continue;
            if (kv[0].Equals("t", StringComparison.OrdinalIgnoreCase) && long.TryParse(kv[1], out var parsedTs))
                timestamp = parsedTs;
            else if (kv[0].Equals("v1", StringComparison.OrdinalIgnoreCase))
                v1Signatures.Add(kv[1]);
        }

        if (!timestamp.HasValue || v1Signatures.Count == 0)
            return false;

        var now = (utcNow ?? DateTimeOffset.UtcNow).ToUnixTimeSeconds();
        if (Math.Abs(now - timestamp.Value) > toleranceSeconds)
            return false;

        var signedPayload = $"{timestamp.Value}.{rawBody}";
        var expected = HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), Encoding.UTF8.GetBytes(signedPayload));

        foreach (var candidate in v1Signatures)
        {
            try
            {
                var candidateBytes = Convert.FromHexString(candidate);
                if (CryptographicOperations.FixedTimeEquals(expected, candidateBytes))
                    return true;
            }
            catch (FormatException)
            {
                // Ignore malformed v1 entry and check remaining entries.
            }
        }

        return false;
    }

    public static bool VerifyPaymobHmacSha512(string canonicalDataToSign, string hmacSecret, string? providedHex)
    {
        if (string.IsNullOrEmpty(canonicalDataToSign) ||
            string.IsNullOrWhiteSpace(hmacSecret) ||
            string.IsNullOrWhiteSpace(providedHex))
            return false;

        var expected = HMACSHA512.HashData(Encoding.UTF8.GetBytes(hmacSecret), Encoding.UTF8.GetBytes(canonicalDataToSign));
        try
        {
            var providedBytes = Convert.FromHexString(providedHex.Trim());
            return CryptographicOperations.FixedTimeEquals(expected, providedBytes);
        }
        catch (FormatException)
        {
            return false;
        }
    }

    /// <summary>
    /// Builds Paymob's canonical 20-field lexicographical transaction concatenation string when <c>obj</c> is present.
    /// </summary>
    public static string? TryBuildPaymobTransactionCanonicalString(string rawJson)
    {
        try
        {
            using var doc = JsonDocument.Parse(rawJson);
            if (!doc.RootElement.TryGetProperty("obj", out var obj) || obj.ValueKind != JsonValueKind.Object)
                return null;

            string Val(JsonElement parent, params string[] path)
            {
                var cur = parent;
                foreach (var seg in path)
                {
                    if (cur.ValueKind != JsonValueKind.Object || !cur.TryGetProperty(seg, out cur))
                        return string.Empty;
                }
                return cur.ValueKind switch
                {
                    JsonValueKind.True => "true",
                    JsonValueKind.False => "false",
                    JsonValueKind.Null or JsonValueKind.Undefined => string.Empty,
                    JsonValueKind.String => cur.GetString() ?? string.Empty,
                    _ => cur.GetRawText()
                };
            }

            return string.Concat(
                Val(obj, "amount_cents"),
                Val(obj, "created_at"),
                Val(obj, "currency"),
                Val(obj, "error_occured"),
                Val(obj, "has_parent_transaction"),
                Val(obj, "id"),
                Val(obj, "integration_id"),
                Val(obj, "is_3d_secure"),
                Val(obj, "is_auth"),
                Val(obj, "is_capture"),
                Val(obj, "is_refunded"),
                Val(obj, "is_standalone_payment"),
                Val(obj, "is_voided"),
                Val(obj, "order", "id"),
                Val(obj, "owner"),
                Val(obj, "pending"),
                Val(obj, "source_data", "pan"),
                Val(obj, "source_data", "sub_type"),
                Val(obj, "source_data", "type"),
                Val(obj, "success"));
        }
        catch
        {
            return null;
        }
    }

    public static NormalizedBillingEvent? TryParseNormalizedEvent(string rawJson, string defaultProvider)
    {
        using var doc = JsonDocument.Parse(rawJson);
        var root = doc.RootElement;
        if (root.ValueKind != JsonValueKind.Object)
            return null;

        // 1. Native Stripe Event format: { "id": "evt_...", "object": "event", "type": "...", "data": { "object": { ... } } }
        if (TryGetStr(root, "id") is string stripeEvtId &&
            TryGetStr(root, "type") is string stripeType &&
            root.TryGetProperty("data", out var dataEl) &&
            dataEl.ValueKind == JsonValueKind.Object &&
            dataEl.TryGetProperty("object", out var objEl) &&
            objEl.ValueKind == JsonValueKind.Object)
        {
            var metaToken = objEl.TryGetProperty("metadata", out var meta) && meta.ValueKind == JsonValueKind.Object
                ? (TryGetStr(meta, "session_token") ?? TryGetStr(meta, "sessionToken"))
                : null;
            var sessionToken = TryGetStr(objEl, "client_reference_id") ?? metaToken;
            var objId = TryGetStr(objEl, "id");
            var objKind = TryGetStr(objEl, "object") ?? string.Empty;

            var extSessionId = objKind.Equals("checkout.session", StringComparison.OrdinalIgnoreCase) ? objId : null;
            var extSubId = objKind.Equals("subscription", StringComparison.OrdinalIgnoreCase)
                ? objId
                : TryGetStr(objEl, "subscription");
            var extCusId = TryGetStr(objEl, "customer");
            var extInvId = objKind.Equals("invoice", StringComparison.OrdinalIgnoreCase)
                ? objId
                : TryGetStr(objEl, "invoice");
            var extPiId = objKind.Equals("payment_intent", StringComparison.OrdinalIgnoreCase)
                ? objId
                : TryGetStr(objEl, "payment_intent");
            var amountPaid = TryGetInt(objEl, "amount_paid") ?? TryGetInt(objEl, "amount_total") ?? TryGetInt(objEl, "amount");
            var amountRefunded = TryGetInt(objEl, "amount_refunded");
            var currency = TryGetStr(objEl, "currency")?.ToUpperInvariant();

            string? extRefundId = null;
            if (stripeType.Equals("charge.refunded", StringComparison.OrdinalIgnoreCase))
            {
                if (objEl.TryGetProperty("refunds", out var refs) &&
                    refs.ValueKind == JsonValueKind.Object &&
                    refs.TryGetProperty("data", out var refArr) &&
                    refArr.ValueKind == JsonValueKind.Array &&
                    refArr.GetArrayLength() > 0)
                {
                    var latestRef = refArr[0];
                    extRefundId = TryGetStr(latestRef, "id");
                    amountRefunded = TryGetInt(latestRef, "amount") ?? amountRefunded;
                }
                extRefundId ??= $"re_from_{stripeEvtId}";
            }

            return new NormalizedBillingEvent(
                Provider: "stripe",
                ExternalEventId: stripeEvtId,
                EventType: NormalizeCanonicalEventType(stripeType),
                SessionToken: sessionToken,
                ExternalSessionId: extSessionId,
                ExternalSubscriptionId: extSubId,
                ExternalCustomerId: extCusId,
                ExternalInvoiceId: extInvId,
                ExternalPaymentIntentId: extPiId,
                ExternalRefundId: extRefundId,
                AmountCents: amountPaid,
                RefundAmountCents: amountRefunded,
                Currency: currency);
        }

        // 2. Native Paymob Transaction Callback: { "type": "TRANSACTION", "obj": { "id": 123, "success": true, ... } }
        if (root.TryGetProperty("obj", out var pmObj) && pmObj.ValueKind == JsonValueKind.Object &&
            TryGetScalarString(pmObj, "id") is string pmTxId)
        {
            var success = pmObj.TryGetProperty("success", out var sEl) && sEl.ValueKind == JsonValueKind.True;
            var isRefunded = pmObj.TryGetProperty("is_refunded", out var rEl) && rEl.ValueKind == JsonValueKind.True;
            var amountCents = TryGetInt(pmObj, "amount_cents");
            var currency = TryGetStr(pmObj, "currency")?.ToUpperInvariant();
            string? specialRef = null;
            if (pmObj.TryGetProperty("order", out var ord) && ord.ValueKind == JsonValueKind.Object)
                specialRef = TryGetStr(ord, "merchant_order_id");
            if (string.IsNullOrWhiteSpace(specialRef) && pmObj.TryGetProperty("payment_key_claims", out var pkc) &&
                pkc.ValueKind == JsonValueKind.Object && pkc.TryGetProperty("extra", out var ext) && ext.ValueKind == JsonValueKind.Object)
            {
                specialRef = TryGetStr(ext, "session_token");
            }

            var evtType = isRefunded
                ? "charge.refunded"
                : (success ? "checkout.session.completed" : "invoice.payment_failed");

            return new NormalizedBillingEvent(
                Provider: "paymob",
                ExternalEventId: $"pm_tx_{pmTxId}_{evtType}",
                EventType: evtType,
                SessionToken: specialRef,
                ExternalInvoiceId: $"pm_inv_{pmTxId}",
                ExternalPaymentIntentId: pmTxId,
                ExternalRefundId: isRefunded ? $"pm_re_{pmTxId}" : null,
                AmountCents: amountCents,
                RefundAmountCents: isRefunded ? amountCents : null,
                Currency: currency);
        }

        // 3. Native Paymob Subscription Webhook: { "paymob_request_id": "...", "trigger_type": "...", "subscription_data": { ... } }
        if (TryGetStr(root, "paymob_request_id") is string pmSubReqId &&
            root.TryGetProperty("subscription_data", out var pmSub) && pmSub.ValueKind == JsonValueKind.Object)
        {
            var trigger = (TryGetStr(root, "trigger_type") ?? string.Empty).Trim().ToLowerInvariant();
            var subId = TryGetScalarString(pmSub, "id");
            var amountCents = TryGetInt(pmSub, "amount_cents");
            var canonicalType = trigger switch
            {
                "successful transaction" => "invoice.paid",
                "canceled" or "cancelled" => "customer.subscription.deleted",
                "suspended" => "invoice.payment_failed",
                _ => "subscription.updated"
            };
            return new NormalizedBillingEvent(
                Provider: "paymob",
                ExternalEventId: pmSubReqId,
                EventType: canonicalType,
                ExternalSubscriptionId: subId != null ? $"pm_sub_{subId}" : null,
                ExternalInvoiceId: $"pm_subinv_{pmSubReqId}",
                AmountCents: amountCents,
                Currency: "EGP");
        }

        // 4. TaskTune Canonical / Sandbox JSON payload: { "eventId": "...", "eventType": "...", "provider": "...", ... }
        var eventId = TryGetStrCI(root, "eventId");
        var eventType = TryGetStrCI(root, "eventType");
        if (string.IsNullOrWhiteSpace(eventId) || string.IsNullOrWhiteSpace(eventType))
            return null;

        var provider = (TryGetStrCI(root, "provider") ?? defaultProvider).Trim().ToLowerInvariant();
        return new NormalizedBillingEvent(
            Provider: provider,
            ExternalEventId: eventId.Trim(),
            EventType: NormalizeCanonicalEventType(eventType),
            SessionToken: TryGetStrCI(root, "sessionToken"),
            ExternalSessionId: TryGetStrCI(root, "externalSessionId"),
            ExternalSubscriptionId: TryGetStrCI(root, "externalSubscriptionId"),
            ExternalCustomerId: TryGetStrCI(root, "externalCustomerId"),
            ExternalInvoiceId: TryGetStrCI(root, "externalInvoiceId"),
            ExternalPaymentIntentId: TryGetStrCI(root, "externalPaymentIntentId"),
            ExternalRefundId: TryGetStrCI(root, "externalRefundId"),
            AmountCents: TryGetIntCI(root, "amountCents"),
            RefundAmountCents: TryGetIntCI(root, "refundAmountCents"),
            Currency: TryGetStrCI(root, "currency")?.ToUpperInvariant(),
            UntrustedSandboxCompanyId: TryGetIntCI(root, "companyId"));
    }

    private static string NormalizeCanonicalEventType(string rawType)
    {
        var t = rawType.Trim().ToLowerInvariant();
        return t switch
        {
            "invoice.payment_succeeded" => "invoice.paid",
            _ => t
        };
    }

    private static string? TryGetStr(JsonElement obj, string prop) =>
        obj.TryGetProperty(prop, out var el) && el.ValueKind == JsonValueKind.String ? el.GetString() : null;

    private static string? TryGetScalarString(JsonElement obj, string prop)
    {
        if (!obj.TryGetProperty(prop, out var el)) return null;
        return el.ValueKind switch
        {
            JsonValueKind.String => el.GetString(),
            JsonValueKind.Number => el.GetInt64().ToString(CultureInfo.InvariantCulture),
            _ => null
        };
    }

    private static int? TryGetInt(JsonElement obj, string prop) =>
        obj.TryGetProperty(prop, out var el) && el.ValueKind == JsonValueKind.Number && el.TryGetInt32(out var v) ? v : null;

    private static string? TryGetStrCI(JsonElement obj, string prop)
    {
        foreach (var p in obj.EnumerateObject())
        {
            if (p.Name.Equals(prop, StringComparison.OrdinalIgnoreCase) && p.Value.ValueKind == JsonValueKind.String)
                return p.Value.GetString();
        }
        return null;
    }

    private static int? TryGetIntCI(JsonElement obj, string prop)
    {
        foreach (var p in obj.EnumerateObject())
        {
            if (p.Name.Equals(prop, StringComparison.OrdinalIgnoreCase) &&
                p.Value.ValueKind == JsonValueKind.Number &&
                p.Value.TryGetInt32(out var v))
                return v;
        }
        return null;
    }
}
