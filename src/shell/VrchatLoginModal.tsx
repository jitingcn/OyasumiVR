import { computed, signal, Text, View } from "nsh";
import { t } from "../i18n";
import { UserStatus } from "../models";
import {
  cancelVrchatLogin,
  deleteProfile,
  forgetRememberedCredentials,
  getVrchatLoginPrefill,
  login,
  logout,
  switchProfile,
  verify2FA,
  vrchat2faRequired,
  vrchatLoginModals,
  vrchatVerifiedLoginPending,
  vrchatActiveProfile,
  vrchatProfiles,
  vrchatStatus,
  vrchatUser,
} from "../services";
import { surfaceUi } from "../services/surface-ui";
import {
  Alert,
  AlertDialog,
  Badge,
  Button,
  Card,
  Dialog,
  Divider,
  Field,
  Icon,
  IconButton,
  Input,
  SettingRow,
  StatusDot,
  Switch,
  type StatusDotKind,
} from "../ui";

function userStatusToDot(status: UserStatus | undefined): StatusDotKind {
  switch (status) {
    case UserStatus.JoinMe:
      return "join-me";
    case UserStatus.Active:
      return "online";
    case UserStatus.AskMe:
      return "ask-me";
    case UserStatus.Busy:
      return "busy";
    default:
      return "offline";
  }
}

function resolveLoginErrorMessage(code: string): string {
  switch (code) {
    case "CHECK_EMAIL":
      return t("comp.vrchat-login-modal.errors.CHECK_EMAIL");
    case "INVALID_CREDENTIALS":
    case "MISSING_CREDENTIALS":
      return t("comp.vrchat-login-modal.errors.INVALID_CREDENTIALS");
    case "LOGIN_REQUIRED":
    case "PROFILE_MISMATCH":
    case "LOGIN_SESSION_EXPIRED":
    case "MISSING_AUTH_COOKIE":
      return t("comp.vrchat-login-modal.errors.LOGIN_SESSION_EXPIRED");
    case "RATE_LIMITED":
      return t("comp.vrchat-login-modal.errors.RATE_LIMITED");
    case "UNSUPPORTED_2FA_METHOD":
      return t("comp.vrchat-login-modal.errors.UNSUPPORTED_2FA_METHOD");
    case "INVALID_CODE":
      return t("comp.vrchat-login-tfa-modal.errors.LAST_CODE_INVALID");
    case "INVALID_FORMAT":
      return t("comp.vrchat-login-tfa-modal.errors.INVALID_FORMAT");
    default:
      return t("comp.vrchat-login-modal.errors.UNEXPECTED_RESPONSE");
  }
}

/** Global VRChat authentication, 2FA verification, and saved account switcher modal. */
export function VrchatLoginModal() {
  const { isModalOpen } = surfaceUi().modals;
  return <If when={isModalOpen("vrchatLogin")}><VrchatLoginForm /></If>;
}

function VrchatLoginForm() {
  const modals = surfaceUi().modals;
  const { isModalOpen, getModalProps, closeModal } = modals;
  const enteredUsername = signal<string | null>(null);
  const enteredPassword = signal<string | null>(null);
  const selectedProfileId = signal<string | undefined>(undefined);
  const remember = signal(true);
  const twoFactorCode = signal("");
  const addingAccount = signal(false);
  const submitting = signal(false);
  const errorMessage = signal<string | null>(null);
  const pendingForgetProfile = signal<{ id: string; label: string } | null>(null);

  const isOpen = computed(() => isModalOpen("vrchatLogin"));
  const prefill = computed(() =>
    isOpen() && (!addingAccount() || selectedProfileId()) && (!vrchatUser() || selectedProfileId())
      ? getVrchatLoginPrefill(selectedProfileId())
      : null
  );
  const username = computed(() => enteredUsername() ?? prefill()?.username ?? "");
  const password = computed(() => enteredPassword() ?? prefill()?.password ?? "");
  const showTwoFactorStep = computed(() =>
    vrchatLoginModals() === modals && (vrchat2faRequired() !== null || vrchatVerifiedLoginPending())
  );
  const showLoggedInAccount = computed(
    () => vrchatStatus() === "LOGGED_IN" && vrchatUser() !== null && !addingAccount() && !showTwoFactorStep()
  );
  const visibleError = computed(() => {
    const initial = getModalProps<{ initialError?: string }>("vrchatLogin")?.initialError;
    return errorMessage() ?? (initial && !submitting() && !showTwoFactorStep() && enteredUsername() === null
      ? resolveLoginErrorMessage(initial) : null);
  });
  const sortedProfiles = computed(() =>
    [...vrchatProfiles()].sort((a, b) => {
      const labelA = (a.displayName ?? a.username ?? "").toLowerCase();
      const labelB = (b.displayName ?? b.username ?? "").toLowerCase();
      return labelA.localeCompare(labelB);
    })
  );
  const canSubmitLogin = computed(
    () => !submitting() && username().trim().length > 0 && password().length > 0
  );
  const canSubmit2FA = computed(() =>
    !submitting() && (vrchatVerifiedLoginPending() || /^[0-9]{6}$/.test(twoFactorCode().trim()))
  );

  const modalTitle = computed(() => {
    if (showLoggedInAccount()) return t("comp.vrchat-accounts-modal.title");
    if (showTwoFactorStep() && vrchat2faRequired()) return t("comp.vrchat-login-tfa-modal.title");
    return t("comp.vrchat-login-modal.title");
  });

  const resetFormState = () => {
    enteredUsername.set(null);
    enteredPassword.set(null);
    selectedProfileId.set(undefined);
    remember.set(true);
    twoFactorCode.set("");
    addingAccount.set(false);
    errorMessage.set(null);
    submitting.set(false);
    pendingForgetProfile.set(null);
  };

  const handleClose = () => {
    cancelVrchatLogin(modals);
    resetFormState();
    closeModal("vrchatLogin");
  };

  const handleLoginSubmit = async () => {
    const user = username().trim();
    const pass = password();
    if (!user || !pass) {
      errorMessage.set(t("comp.vrchat-login-modal.errors.INVALID_CREDENTIALS"));
      return;
    }
    submitting.set(true);
    errorMessage.set(null);
    try {
      const result = await login(user, pass, remember(), selectedProfileId(), modals);
      if (result.status === "LOGGED_IN") {
        handleClose();
      } else if (result.status === "2FA_REQUIRED") {
        twoFactorCode.set("");
      } else if (result.error !== "CANCELLED") {
        errorMessage.set(resolveLoginErrorMessage(result.error));
      }
    } catch {
      errorMessage.set(t("comp.vrchat-login-modal.errors.UNEXPECTED_RESPONSE"));
    } finally {
      submitting.set(false);
    }
  };

  const handleVerify2FA = async () => {
    const code = twoFactorCode().trim();
    if (!vrchatVerifiedLoginPending() && !/^[0-9]{6}$/.test(code)) {
      errorMessage.set(t("comp.vrchat-login-tfa-modal.errors.INVALID_FORMAT"));
      return;
    }
    submitting.set(true);
    errorMessage.set(null);
    try {
      const result = await verify2FA(code, undefined, modals);
      if (result.status === "LOGGED_IN") {
        handleClose();
      } else if (result.error !== "CANCELLED") {
        twoFactorCode.set("");
        errorMessage.set(resolveLoginErrorMessage(result.error));
      }
    } catch {
      errorMessage.set(t("comp.vrchat-login-modal.errors.UNEXPECTED_RESPONSE"));
    } finally {
      submitting.set(false);
    }
  };

  const handleSwitchProfile = async (profileId: string) => {
    submitting.set(true);
    errorMessage.set(null);
    try {
      const result = await switchProfile(profileId, modals);
      if (result.status === "ERROR" && result.error === "CANCELLED") return;
      resetFormState();
      if (result.status !== "LOGGED_IN") {
        selectedProfileId.set(profileId);
        addingAccount.set(true);
      }
      if (result.status === "ERROR") errorMessage.set(resolveLoginErrorMessage(result.error));
    } catch {
      errorMessage.set(t("comp.vrchat-login-modal.errors.UNEXPECTED_RESPONSE"));
    } finally {
      submitting.set(false);
    }
  };

  const handleLogout = async () => {
    submitting.set(true);
    errorMessage.set(null);
    try {
      await logout();
      resetFormState();
    } catch {
      errorMessage.set(resolveLoginErrorMessage("UNEXPECTED_RESPONSE"));
    } finally {
      submitting.set(false);
    }
  };

  const confirmForgetProfile = async () => {
    const target = pendingForgetProfile();
    if (!target) return;
    pendingForgetProfile.set(null);
    submitting.set(true);
    try {
      await deleteProfile(target.id);
      resetFormState();
    } catch {
      errorMessage.set(resolveLoginErrorMessage("UNEXPECTED_RESPONSE"));
    } finally {
      submitting.set(false);
    }
  };

  const changeRemember = async (checked: boolean) => {
    const profileId = selectedProfileId() ?? (!addingAccount() ? vrchatActiveProfile()?.id : undefined);
    if (!checked && profileId && prefill()?.password) {
      submitting.set(true);
      try {
        await forgetRememberedCredentials(profileId);
      } catch {
        errorMessage.set(resolveLoginErrorMessage("UNEXPECTED_RESPONSE"));
        return;
      } finally {
        submitting.set(false);
      }
    }
    remember.set(checked);
  };

  return (
    <>
      <Dialog
        testID="vrchat-login-modal"
        open={isOpen()}
        size="md"
        title={modalTitle()}
        showCloseButton
        closeLabel={t("shared.modals.close")}
        onOpenChange={(event) => {
          if (!event.open) {
            handleClose();
          }
        }}
      >
        <View class="gap-4">
          <If when={visibleError() !== null}>
            <Alert testID="vrc-login-error" tone="destructive" description={visibleError()!} />
          </If>

          <If when={showLoggedInAccount()}>
            <View class="gap-3" testID="vrc-account-panel">
              <If
                when={sortedProfiles().length > 0}
                else={
                  <Card variant="elevated" padding="sm">
                    <View class="flex-row items-center justify-between gap-3">
                      <View class="min-w-0 flex-1 gap-1">
                        <View class="flex-row items-center gap-2">
                          <StatusDot status={userStatusToDot(vrchatUser()?.status)} size="md" />
                          <Text class="truncate text-(length:--type-base) font-semibold text-foreground">
                            {vrchatUser()?.displayName ?? ""}
                          </Text>
                        </View>
                        <If when={Boolean(vrchatUser()?.statusDescription)}>
                          <Text class="truncate text-(length:--type-xs) text-muted-foreground">
                            {vrchatUser()?.statusDescription ?? ""}
                          </Text>
                        </If>
                      </View>
                      <Button
                        testID="vrc-logout-btn"
                        variant="destructive"
                        size="sm"
                        icon="log-out"
                        loading={submitting()}
                        label={t("settings.integrations.disconnect")}
                        onPress={() => void handleLogout()}
                      />
                    </View>
                  </Card>
                }
              >
                <View class="gap-2">
                  <Text class="text-(length:--type-xs) text-muted-foreground">
                    {t("comp.vrchat-accounts-modal.description")}
                  </Text>
                  <Each of={sortedProfiles()} key={(profile) => profile.id}>
                    {(profile) => {
                      const isCurrent = () => vrchatActiveProfile()?.id === profile().id;
                      const displayLabel = () =>
                        profile().displayName ??
                        profile().username ??
                        t("comp.vrchat-accounts-modal.unknownAccount");
                      return (
                        <Card
                          variant={isCurrent() ? "elevated" : "inset"}
                          padding="sm"
                          class={isCurrent() ? "border border-primary/50" : ""}
                        >
                          <View class="gap-1.5">
                            <View class="flex-row items-center justify-between gap-2">
                              <View class="min-w-0 flex-1 flex-row items-center gap-2">
                                <If when={isCurrent()}>
                                  <StatusDot
                                    status={userStatusToDot(vrchatUser()?.status)}
                                    size="sm"
                                  />
                                </If>
                                <Text class="truncate text-(length:--type-sm) font-medium text-foreground">
                                  {displayLabel()}
                                </Text>
                                <If when={isCurrent()}>
                                  <Badge
                                    size="sm"
                                    tone="success"
                                    label={t("comp.main-status-bar.active")}
                                  />
                                </If>
                              </View>
                              <View class="flex-row items-center gap-1.5">
                                <If
                                  when={isCurrent()}
                                  else={
                                    <Button
                                      testID={`vrc-switch-profile-${profile().id}`}
                                      variant="secondary"
                                      size="sm"
                                      disabled={submitting() || profile().secretLocked}
                                      label={t("shared.modals.login")}
                                      onPress={() => void handleSwitchProfile(profile().id)}
                                    />
                                  }
                                >
                                  <Button
                                    testID="vrc-logout-btn"
                                    variant="destructive"
                                    size="sm"
                                    icon="log-out"
                                    loading={submitting()}
                                    label={t("settings.integrations.disconnect")}
                                    onPress={() => void handleLogout()}
                                  />
                                </If>
                                <IconButton
                                  testID={`vrc-forget-profile-${profile().id}`}
                                  icon="trash"
                                  size="sm"
                                  variant="ghost"
                                  disabled={submitting()}
                                  accessibilityLabel={t("comp.vrchat-accounts-modal.forget.tooltip")}
                                  onPress={() =>
                                    pendingForgetProfile.set({
                                      id: profile().id,
                                      label: displayLabel(),
                                    })
                                  }
                                />
                              </View>
                            </View>
                            <If when={Boolean(profile().secretLocked)}>
                              <View class="flex-row items-center gap-1.5">
                                <Icon name="lock" size={12} mono tone="warning" />
                                <Text class="text-(length:--type-xs) text-warning">
                                  {t("comp.vrchat-accounts-modal.locked")}
                                </Text>
                              </View>
                            </If>
                          </View>
                        </Card>
                      );
                    }}
                  </Each>
                </View>
              </If>

              <View class="flex-row items-center justify-between gap-2 pt-1">
                <Button
                  testID="vrc-add-account-btn"
                  variant="outline"
                  size="sm"
                  icon="plus"
                  disabled={submitting()}
                  label={t("comp.vrchat-accounts-modal.add")}
                  onPress={() => {
                    resetFormState();
                    addingAccount.set(true);
                  }}
                />
                <Button
                  variant="secondary"
                  size="sm"
                  label={t("shared.modals.close")}
                  onPress={handleClose}
                />
              </View>
            </View>
          </If>

          <If when={showTwoFactorStep()}>
            <View class="gap-3" testID="vrc-2fa-form">
              <If when={username().trim().length > 0}>
                <Text class="text-(length:--type-sm) font-medium text-foreground">
                  {t("comp.vrchat-login-tfa-modal.loggingInAs")} {username().trim()}
                </Text>
              </If>
              <If when={!vrchatVerifiedLoginPending()}>
                <Text class="text-(length:--type-sm) text-muted-foreground">
                  {t("comp.vrchat-login-tfa-modal.description")}
                </Text>
                <Field label={t("comp.vrchat-login-tfa-modal.title")}>
                  <Input
                    testID="vrc-2fa-code-input"
                    value={twoFactorCode()}
                    maxLength={6}
                    placeholder="123456"
                    onChange={(event) => twoFactorCode.set(event.value)}
                    onSubmit={() => {
                      if (canSubmit2FA()) void handleVerify2FA();
                    }}
                  />
                </Field>
              </If>

              <View class="flex-row items-center justify-end gap-2 pt-1">
                <Button
                  testID="vrc-2fa-back-btn"
                  variant="secondary"
                  size="sm"
                  label={t("shared.modals.cancel")}
                  onPress={() => {
                    cancelVrchatLogin(modals);
                    resetFormState();
                  }}
                />
                <Button
                  testID="vrc-2fa-submit-btn"
                  variant="primary"
                  size="sm"
                  disabled={!canSubmit2FA()}
                  loading={submitting()}
                  label={vrchatVerifiedLoginPending() ? t("shared.modals.retry") : t("shared.modals.login")}
                  onPress={() => void handleVerify2FA()}
                />
              </View>
            </View>
          </If>

          <If when={!showLoggedInAccount() && !showTwoFactorStep()}>
            <View class="gap-3" testID="vrc-login-form">
              <If when={sortedProfiles().length > 0 && !addingAccount()}>
                <View class="gap-2" testID="vrc-saved-accounts">
                  <Text class="text-(length:--type-xs) font-semibold text-muted-foreground">
                    {t("comp.vrchat-accounts-modal.description")}
                  </Text>
                  <Each of={sortedProfiles()} key={(profile) => profile.id}>
                    {(profile) => {
                      const displayLabel = () =>
                        profile().displayName ??
                        profile().username ??
                        t("comp.vrchat-accounts-modal.unknownAccount");
                      return (
                        <Card variant="inset" padding="sm">
                          <View class="gap-1.5">
                            <View class="flex-row items-center justify-between gap-2">
                              <Text class="min-w-0 flex-1 truncate text-(length:--type-sm) font-medium text-foreground">
                                {displayLabel()}
                              </Text>
                              <View class="flex-row items-center gap-1.5">
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={submitting() || profile().secretLocked}
                                  label={t("shared.modals.login")}
                                  onPress={() => void handleSwitchProfile(profile().id)}
                                />
                                <IconButton
                                  icon="trash"
                                  size="sm"
                                  variant="ghost"
                                  disabled={submitting()}
                                  accessibilityLabel={t("comp.vrchat-accounts-modal.forget.tooltip")}
                                  onPress={() =>
                                    pendingForgetProfile.set({
                                      id: profile().id,
                                      label: displayLabel(),
                                    })
                                  }
                                />
                              </View>
                            </View>
                            <If when={Boolean(profile().secretLocked)}>
                              <View class="flex-row items-center gap-1.5">
                                <Icon name="lock" size={12} mono tone="warning" />
                                <Text class="text-(length:--type-xs) text-warning">
                                  {t("comp.vrchat-accounts-modal.locked")}
                                </Text>
                              </View>
                            </If>
                          </View>
                        </Card>
                      );
                    }}
                  </Each>
                  <Divider />
                </View>
              </If>

              <Field label={t("comp.vrchat-login-modal.username")}>
                <Input
                  testID="vrc-username-input"
                  leadingIcon="user"
                  value={username()}
                  placeholder={t("comp.vrchat-login-modal.username")}
                  onChange={(event) => {
                    if (enteredPassword() === null && event.value !== prefill()?.username) {
                      enteredPassword.set("");
                    }
                    enteredUsername.set(event.value);
                  }}
                />
              </Field>

              <Field label={t("comp.vrchat-login-modal.password")}>
                <Input
                  testID="vrc-password-input"
                  leadingIcon="lock"
                  masked
                  value={password()}
                  placeholder={t("comp.vrchat-login-modal.password")}
                  onChange={(event) => enteredPassword.set(event.value)}
                  onSubmit={() => {
                    if (canSubmitLogin()) void handleLoginSubmit();
                  }}
                />
              </Field>

              <Card variant="inset" padding="none">
                <SettingRow
                  compact
                  title={t("comp.vrchat-login-modal.rememberCredentials")}
                >
                  <Switch
                    testID="vrc-remember-checkbox"
                    checked={remember()}
                    accessibilityLabel={t("comp.vrchat-login-modal.rememberCredentials")}
                    disabled={submitting()}
                    onChange={(event) => void changeRemember(event.checked)}
                  />
                </SettingRow>
              </Card>

              <View class="gap-1.5">
                <Text class="text-(length:--type-xs) text-muted-foreground">
                  {t("comp.vrchat-login-modal.disclaimers.use")}
                </Text>
                <Text class="text-(length:--type-xs) text-muted-foreground">
                  {t("comp.vrchat-login-modal.disclaimers.brand")}
                </Text>
                <Text class="text-(length:--type-xs) text-muted-foreground">
                  {t("comp.vrchat-login-modal.disclaimers.liability")}
                </Text>
              </View>

              <View class="flex-row items-center justify-end gap-2 pt-1">
                <If when={addingAccount()}>
                  <Button
                    variant="secondary"
                    size="sm"
                    label={t("shared.modals.back")}
                    onPress={() => {
                      cancelVrchatLogin(modals);
                      resetFormState();
                    }}
                  />
                </If>
                <Button
                  testID="vrc-login-cancel-btn"
                  variant="secondary"
                  size="sm"
                  label={t("shared.modals.cancel")}
                  onPress={handleClose}
                />
                <Button
                  testID="vrc-login-submit-btn"
                  variant="primary"
                  size="sm"
                  icon="log-in"
                  disabled={!canSubmitLogin()}
                  loading={submitting()}
                  label={t("shared.modals.login")}
                  onPress={() => void handleLoginSubmit()}
                />
              </View>
            </View>
          </If>
        </View>
      </Dialog>

      <AlertDialog
        open={pendingForgetProfile() !== null}
        title={t("comp.vrchat-accounts-modal.forget.title")}
        description={t("comp.vrchat-accounts-modal.forget.message", {
          account: pendingForgetProfile()?.label ?? "",
        })}
        cancelLabel={t("shared.modals.cancel")}
        confirmLabel={t("comp.vrchat-accounts-modal.forget.confirm")}
        destructive
        onCancel={() => pendingForgetProfile.set(null)}
        onConfirm={() => void confirmForgetProfile()}
      />
    </>
  );
}
